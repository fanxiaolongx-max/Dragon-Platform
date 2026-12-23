"""Versioned offline WeChat archive. The watcher prunes only with a local retention policy and verified backup."""
import argparse
import contextlib
from collections import defaultdict
import fcntl
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shutil
import sqlite3
import stat
import subprocess
import sys
import time

HOME = Path.home() / '.local/share/wechat-archive'
ROOT = HOME / 'volume'
DISK = Path('/Volumes/256G')
IMAGE = DISK / 'WechatArchive.sparsebundle'
LIVE = Path('/Volumes/512G/wechat-local-vault')
CONFIG = Path.home() / '.config/wechat-local-vault.json'


def account():
    db = Path(json.loads(CONFIG.read_text())['db_base_path']).expanduser()
    if not db.is_absolute() or db.name != 'db_storage':
        raise ValueError('Invalid account')
    return db.parent


def uuid(path):
    return plistlib.loads(subprocess.check_output(['diskutil','info','-plist',str(path)]))['VolumeUUID']


def mount():
    settings = json.loads((HOME / 'volume.json').read_text())
    if not DISK.is_mount() or uuid(DISK) != settings['disk'] or IMAGE.is_symlink() or not IMAGE.is_dir():
        raise RuntimeError('Archive disk unavailable')
    if not ROOT.is_mount():
        subprocess.run(['hdiutil','attach','-nobrowse','-stdinpass','-mountpoint',str(ROOT),str(IMAGE)],
                       input=(HOME/'unlock').read_bytes(), check=True, stdout=subprocess.DEVNULL)
    if not ROOT.is_mount() or uuid(ROOT) != settings['volume'] or account().name != settings['account']:
        raise RuntimeError('Wrong archive volume or account')


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def stamp(p):
    s = p.lstat()
    if not stat.S_ISREG(s.st_mode):
        raise ValueError('Expected regular file')
    return f'{s.st_ino}:{s.st_size}:{s.st_mtime_ns}:{s.st_ctime_ns}'


def space():
    for d in (DISK, ROOT):
        if not d.is_mount() or shutil.disk_usage(d).free < 3 * 1024**3:
            raise RuntimeError('Disk missing or low space')


def files(root):
    def fail(e):
        raise e
    for folder, dirs, names in os.walk(root, onerror=fail):
        base = Path(folder)
        for name in names:
            p = base/name
            if not p.is_symlink() and p.is_file():
                yield p


def catalog():
    db = sqlite3.connect(ROOT/'index.sqlite')
    db.execute('CREATE TABLE IF NOT EXISTS media(path TEXT PRIMARY KEY, src TEXT, dst TEXT, hash TEXT, bytes INTEGER)')
    return db


def backup_media(db, src):
    count = changed = total = 0
    if not (src/'msg').is_dir() or (src/'msg').is_symlink():
        raise RuntimeError('No media directory')
    for p in files(src/'msg'):
        if count % 500 == 0:
            db.commit()
            space()
        rel = str(p.relative_to(src))
        dest = ROOT/'media'/rel
        before = stamp(p)
        count += 1
        total += p.stat().st_size
        row = db.execute('SELECT src,dst,hash FROM media WHERE path=?',(rel,)).fetchone()
        if row and before == row[0] and dest.exists() and stamp(dest) == row[1]:
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = ROOT/'incoming.tmp'
        tmp.unlink(missing_ok=True)
        with p.open('rb') as r, tmp.open('xb') as w:
            shutil.copyfileobj(r,w,1024*1024)
            w.flush()
            os.fsync(w.fileno())
        checksum = digest(tmp)
        if digest(p) != checksum or stamp(p) != before:
            raise RuntimeError('Media changed while copying')
        if dest.exists():
            old = digest(dest)
            if row and row[2] != old:
                raise RuntimeError('Stored content modified')
            if old != checksum:
                version = ROOT/'versions'/old/rel
                version.parent.mkdir(parents=True,exist_ok=True)
                if not version.exists():
                    os.link(dest,version)
                elif digest(version) != old:
                    raise RuntimeError('Version mismatch')
        tmp.chmod(0o400)
        tmp.replace(dest)
        db.execute('INSERT OR REPLACE INTO media VALUES(?,?,?,?,?)',
                   (rel,before,stamp(dest),checksum,dest.stat().st_size))
        changed += 1
        if changed % 10000 == 0:
            print('copied',changed,flush=True)
    db.commit()
    print('media',count,'bytes',total,'updated',changed,flush=True)


def check_sqlite(p):
    with contextlib.closing(sqlite3.connect(p.as_uri()+'?immutable=1',uri=True)) as con:
        if con.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
            raise RuntimeError('Database integrity check failed: '+p.name)


def latest():
    folder = ROOT/'snapshots'
    return max((p for p in folder.glob('????????T??????Z') if (p/'manifest.json').is_file()),default=None)


def mirror_files():
    base = LIVE/'decrypted/current'
    paths = {str(p.relative_to(base)):p for p in base.glob('*/*.db') if not p.name.endswith('_fts.db') and p.is_file() and not p.is_symlink()}
    if not any(k.removeprefix('message/message_').removesuffix('.db').isdigit() for k in paths) or 'contact/contact.db' not in paths:
        raise RuntimeError('Incomplete mirror')
    if any(p.stat().st_size for p in base.glob('*/*.db-wal')):
        raise RuntimeError('Uncheckpointed mirror')
    return paths


def fresh():
    # Compare metadata only. Never read decryption credentials into the archive.
    folder = account()/'db_storage'
    states = list((LIVE/'realtime/state').glob('*.json'))
    if not states:
        return False
    for f in states:
        src = folder/f.stem.replace('__','/')
        fp = [[p.stat().st_size,p.stat().st_mtime_ns] if p.exists() else None
              for p in (src,Path(str(src)+'-wal'))]
        if not src.exists() or json.loads(f.read_text()).get('src') != fp:
            return False
    return True


def mirror_stamp(rel, p):
    # Reading a DB through SQLite can change ctime on the HFS+ mirror.
    # Include the original WAL fingerprint to distinguish writes in the same second.
    state = LIVE/'realtime/state'/(rel.replace('/', '__')+'.json')
    fp = json.loads(state.read_text())['src'] if state.exists() else None
    return [stamp(p).rsplit(':',1)[0], fp]


def snapshot():
    space()
    prev = latest()
    manifest = json.loads((prev/'manifest.json').read_text()) if prev else {}
    stage = ROOT/'staging'
    if stage.exists():
        shutil.rmtree(stage)
    with (LIVE/'realtime/sync.lock').open('rb') as lock:
        fcntl.flock(lock, fcntl.LOCK_SH)
        paths = mirror_files()
        if not fresh():
            raise RuntimeError('Waiting for realtime sync')
        if manifest.keys()-paths.keys():
            raise RuntimeError('Mirror database missing')
        changed = [r for r,p in paths.items() if manifest.get(r,{}).get('src') != mirror_stamp(r,p)]
        if not changed:
            return prev
        if prev:
            subprocess.run(['/bin/cp','-cR',str(prev),str(stage)],check=True)
        else:
            stage.mkdir()
        for rel in changed:
            src, dst = paths[rel], stage/rel
            before = mirror_stamp(rel,src)
            dst.parent.mkdir(parents=True,exist_ok=True)
            if dst.exists():
                dst.chmod(0o600)
            # APFS clones preserve prior versions. Write only differing blocks.
            with src.open('rb') as r, dst.open('r+b' if dst.exists() else 'w+b') as w:
                sha = hashlib.sha256()
                while block := r.read(65536):
                    sha.update(block)
                    if w.read(len(block)) != block:
                        w.seek(r.tell()-len(block))
                        w.write(block)
                w.truncate(r.tell())
                w.flush()
                os.fsync(w.fileno())
            if mirror_stamp(rel,src) != before:
                raise RuntimeError('Mirror changed')
            dst.chmod(0o400)
            manifest[rel] = dict(src=before,hash=sha.hexdigest())
    for rel in changed:
        if digest(stage/rel) != manifest[rel]['hash']:
            raise RuntimeError('Snapshot mismatch')
        check_sqlite(stage/rel)
    (stage/'manifest.json').write_text(json.dumps(manifest))
    dest = ROOT/'snapshots'/time.strftime('%Y%m%dT%H%M%SZ',time.gmtime())
    dest.parent.mkdir(exist_ok=True)
    stage.rename(dest)
    print('snapshot',dest.name,'databases',len(paths),'changed',len(changed),flush=True)
    return dest


def verify(db, snap):
    if not snap or db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
        raise RuntimeError('Missing snapshot or invalid catalog')
    manifest = json.loads((snap/'manifest.json').read_text())
    for rel, meta in manifest.items():
        if digest(snap/rel) != meta['hash']:
            raise RuntimeError('Snapshot hash mismatch')
        check_sqlite(snap/rel)
    count = total = 0
    for rel, checksum, size in db.execute('SELECT path,hash,bytes FROM media'):
        if digest(ROOT/'media'/rel) != checksum:
            raise RuntimeError('Media verification failed')
        count += 1
        total += size
    print('verified',snap.name,'databases',len(manifest),'media',count,'bytes',total,flush=True)


RETENTION = HOME / 'retention.json'
DAY = 86400


def guard_cleanup(src, policy):
    mount()
    space()
    recovery = LIVE.parent / '.wechat-archive-recovery'
    if (not LIVE.parent.is_mount() or uuid(LIVE.parent) != policy['recovery_disk']
            or src != account() or src != Path(policy['account_path'])
            or src.resolve() != src or src.parent.name != 'xwechat_files'
            or recovery.is_symlink() or (ROOT/'media').is_symlink()):
        raise RuntimeError('Cleanup volume or account mismatch')
    for name in ('unlock', 'volume.json'):
        primary, copy = HOME/name, recovery/name
        if (primary.is_symlink() or copy.is_symlink() or not primary.stat().st_size
                or digest(primary) != digest(copy)):
            raise RuntimeError('Recovery copy mismatch')


def readable_image(path):
    import wv_media
    try:
        wv_media.decode_dat_bytes(path.read_bytes(), None)
        return True
    except (ValueError, IndexError):
        return False


def candidates(db, src, cutoff):
    groups = defaultdict(list)
    for p in files(src/'msg'):
        rel = p.relative_to(src)
        if (len(rel.parts) < 3 or rel.parts[1] not in ('attach', 'video', 'file')
                or any(part.startswith('.') for part in rel.parts)
                or p.suffix.lower() in ('.tmp', '.part', '.download', '.crdownload')):
            continue
        st = p.lstat()
        if (not stat.S_ISREG(st.st_mode) or not st.st_size or
                max(st.st_mtime, st.st_ctime, getattr(st, 'st_birthtime', 0)) >= cutoff):
            continue
        dest = ROOT/'media'/rel
        row = db.execute('SELECT src,dst,hash,bytes FROM media WHERE path=?',(str(rel),)).fetchone()
        if (not row or p.resolve() != p or dest.resolve() != dest
                or stamp(p) != row[0] or stamp(dest) != row[1] or st.st_size != row[3]):
            raise RuntimeError('Attachment changed or not archived')
        groups[(st.st_dev, st.st_ino)].append((p, dest, row, st))
    for group in groups.values():
        # All hard links must be eligible, including any outside the message tree.
        if any(st.st_nlink != len(group) for _, _, _, st in group):
            continue
        if any(p.parent.name == 'Img' and p.suffix == '.dat' and not readable_image(dest)
               for p, dest, _, _ in group):
            continue
        yield group


def prune(db, src, snap, policy):
    guard_cleanup(src, policy)
    groups = list(candidates(db, src, time.time() - 30*DAY))
    if not groups:
        return 0, 0
    # Validate the entire batch before the first unlink, including the latest DB snapshot.
    verify(db, snap)
    manifest = json.loads((snap/'manifest.json').read_text())
    if snap != latest() or manifest.keys() != mirror_files().keys():
        raise RuntimeError('Incomplete cleanup snapshot')
    for group in groups:
        for p, dest, row, _ in group:
            if digest(p) != row[2] or digest(dest) != row[2]:
                raise RuntimeError('Attachment hash mismatch')
    guard_cleanup(src, policy)
    count = size = 0
    for group in groups:
        for i, (p, dest, row, st) in enumerate(group):
            if count % 100 == 0:
                space()
            if dest.resolve() != dest or stamp(dest) != row[1] or p.parent.resolve() != p.parent:
                raise RuntimeError('Attachment path or archive changed')
            # Unlinking a sibling updates ctime. Recheck the inode, content and link count.
            fd = os.open(p.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                if i and digest(p) != row[2]:
                    raise RuntimeError('Linked attachment changed')
                now = os.stat(p.name, dir_fd=fd, follow_symlinks=False)
                if (not os.path.samestat(now, st) or now.st_nlink != len(group)-i
                        or now.st_mtime_ns != st.st_mtime_ns or now.st_size != st.st_size
                        or (not i and now.st_ctime_ns != st.st_ctime_ns)):
                    raise RuntimeError('Attachment changed before cleanup')
                os.unlink(p.name, dir_fd=fd)
            finally:
                os.close(fd)
            count += 1
        size += group[0][3].st_size
    return count, size


def daily_cleanup(db, src, snap):
    if not RETENTION.is_file():
        return
    policy = json.loads(RETENTION.read_text())
    if policy.get('days') != 30:
        return
    db.execute('CREATE TABLE IF NOT EXISTS cleanup(date TEXT PRIMARY KEY, removed INTEGER, bytes INTEGER)')
    today = time.strftime('%Y-%m-%d')
    if db.execute('SELECT 1 FROM cleanup WHERE date=?',(today,)).fetchone():
        return
    count, size = prune(db, src, snap, policy)
    db.execute('INSERT INTO cleanup VALUES(?,?,?)',(today,count,size))
    db.commit()
    print('retention 30d removed',count,'bytes',size,flush=True)


def run_once(automatic=False):
    mount()
    src = account()
    with contextlib.closing(catalog()) as db:
        try:
            snap = snapshot()
        finally:
            backup_media(db, src)
        if automatic:
            daily_cleanup(db, src, snap)


def query(args):
    mount()
    snap = latest()
    if args[:1] == ['list']:
        for p in sorted((ROOT/'snapshots').glob('????????T??????Z')):
            print(p.name)
        return
    if args[:1] == ['--at'] and len(args)>1:
        snap = next((p for p in (ROOT/'snapshots').glob('????????T??????Z') if p.name==args[1]),None)
        args = args[2:]
    if not snap or not args:
        raise SystemExit('Missing archive snapshot or command')
    if args[0] in ('contacts','sessions','search','members','stats'):
        from wv_query import vc
        return vc.main(['--decrypted-dir',str(snap),*args])
    if args[0] not in ('history','recent','latest','media','export-media'):
        raise SystemExit('Unknown archive query')
    import wv_media
    import wv_query
    sys.argv[1:] = args
    wv_media.ARCHIVE = snap
    if args[0] in ('media','export-media'):
        return wv_media.main()
    return wv_query.main()


def main():
    os.umask(0o077)
    if sys.argv[1:2] == ['query']:
        return query(sys.argv[2:])
    parser = argparse.ArgumentParser()
    parser.add_argument('task',choices=['sync','verify','watch'])
    task = parser.parse_args().task
    while True:
        try:
            with (HOME/'writer.lock').open('a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                if task == 'verify':
                    mount()
                    with contextlib.closing(catalog()) as db:
                        verify(db,latest())
                else:
                    run_once(automatic=True)
            if task != 'watch':
                return
            time.sleep(600)
        except Exception as exc:
            if task != 'watch':
                raise
            import traceback
            location = [(f.name, f.lineno) for f in traceback.extract_tb(exc.__traceback__) if f.filename == __file__]
            print('archive retry',type(exc).__name__,getattr(exc,'errno',None),location,file=sys.stderr,flush=True)
            time.sleep(60)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
