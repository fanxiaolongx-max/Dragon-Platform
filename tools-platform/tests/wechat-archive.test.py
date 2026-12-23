"""Run with python3 tests/wechat-archive.test.py. No live account or mounted disks required."""
import contextlib
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend/agent-skills/wechat-vault/scripts'))
import wv_archive as archive


class Archive(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.src = self.root / 'account'
        self.dst = self.root / 'archive'
        self.dst.mkdir()
        overrides = patch.multiple(archive, ROOT=self.dst, LIVE=self.root/'mirror', space=lambda: None)
        overrides.start()
        self.addCleanup(overrides.stop)
        self.media = self.src / 'msg/file/2026-01/test.pdf'
        self.media.parent.mkdir(parents=True)
        self.media.write_bytes(b'first')

    def test_retention_and_verification(self):
        with contextlib.closing(archive.catalog()) as db:
            archive.backup_media(db,self.src)
            rel = self.media.relative_to(self.src)
            saved = self.dst/'media'/rel
            sha = archive.digest(saved)
            self.media.write_bytes(b'second')
            archive.backup_media(db,self.src)
            self.media.unlink()
            archive.backup_media(db,self.src)
            self.assertEqual(saved.read_bytes(),b'second')
            self.assertEqual((self.dst/'versions'/sha/rel).read_bytes(),b'first')
            self.media.write_bytes(b'third')
            saved.chmod(0o600)
            saved.write_bytes(b'corrupt')
            with self.assertRaises(RuntimeError):
                archive.backup_media(db,self.src)

    def retention_fixture(self):
        db = archive.catalog()
        self.addCleanup(db.close)
        snap = self.dst / 'snapshots/20260101T000000Z'
        snap.mkdir(parents=True)
        (snap/'manifest.json').write_text('{}')
        mock = patch.multiple(archive, guard_cleanup=lambda *_: None, mirror_files=lambda: {})
        mock.start()
        self.addCleanup(mock.stop)
        return db, snap

    def test_cutoff_links_and_scope(self):
        db, snap = self.retention_fixture()
        link = self.media.with_name('linked.pdf')
        os.link(self.media, link)
        shared = self.media.with_name('shared.pdf')
        shared.write_bytes(b'shared')
        os.link(shared, self.root/'outside')
        temp = self.media.with_name('unfinished.part')
        temp.write_bytes(b'part')
        other = self.src/'msg/other'
        other.write_bytes(b'other')
        archive.backup_media(db, self.src)
        self.assertEqual(archive.prune(db,self.src,snap,{}),(0,0))
        with patch.object(archive.time,'time',return_value=archive.time.time()+31*archive.DAY):
            self.assertEqual(archive.prune(db,self.src,snap,{}),(2,5))
        self.assertFalse(self.media.exists())
        self.assertFalse(link.exists())
        self.assertTrue(all(p.exists() for p in (temp,shared,other)))
        self.assertEqual((self.dst/'media'/self.media.relative_to(self.src)).read_bytes(),b'first')

    def test_bad_archive_stops_whole_batch(self):
        db, snap = self.retention_fixture()
        other = self.media.with_name('other.pdf')
        other.write_bytes(b'second')
        archive.backup_media(db, self.src)
        db.execute("UPDATE media SET hash='bad' WHERE path LIKE '%other.pdf'")
        db.commit()
        with patch.object(archive.time,'time',return_value=archive.time.time()+31*archive.DAY):
            with self.assertRaisesRegex(RuntimeError,'verification failed'):
                archive.prune(db,self.src,snap,{})
        self.assertTrue(other.exists() and self.media.exists())

    def test_changed_source_and_missing_recovery_stop_deletion(self):
        db, snap = self.retention_fixture()
        archive.backup_media(db, self.src)
        self.media.write_bytes(b'edited')
        with patch.object(archive.time,'time',return_value=archive.time.time()+31*archive.DAY):
            with self.assertRaisesRegex(RuntimeError,'changed'):
                archive.prune(db,self.src,snap,{})
        with patch.object(archive,'guard_cleanup',side_effect=FileNotFoundError):
            with self.assertRaises(FileNotFoundError):
                archive.prune(db,self.src,snap,{})
        self.assertEqual(self.media.read_bytes(),b'edited')

    def test_daily_schedule_and_failed_sync(self):
        db, snap = self.retention_fixture()
        config = self.root/'policy'
        config.write_text('{"days":30}')
        with patch.object(archive,'RETENTION',config), patch.object(archive,'prune',return_value=(0,0)) as prune:
            for _ in range(2):
                archive.daily_cleanup(db,self.src,snap)
            prune.assert_called_once()
        with patch.multiple(archive,mount=lambda: None,account=lambda: self.src), \
                patch.object(archive,'snapshot',side_effect=RuntimeError), patch.object(archive,'daily_cleanup') as cleanup:
            with self.assertRaises(RuntimeError):
                archive.run_once(automatic=True)
            cleanup.assert_not_called()

    @unittest.skipUnless(sys.platform=='darwin','APFS clone snapshots')
    def test_deleted_rows_survive_in_old_snapshot(self):
        lock = archive.LIVE/'realtime/sync.lock'
        lock.parent.mkdir(parents=True)
        lock.touch()
        for rel in ('contact/contact.db','message/message_0.db'):
            p = archive.LIVE/'decrypted/current'/rel
            p.parent.mkdir(parents=True)
            with contextlib.closing(sqlite3.connect(p)) as con:
                con.execute('CREATE TABLE messages(id INTEGER)')
                con.execute('INSERT INTO messages VALUES (1)')
                con.commit()
        with patch.object(archive,'fresh',return_value=True), patch.object(archive.time,'strftime',side_effect=['20260101T010101Z','20260101T020202Z']):
            old = archive.snapshot()
            with contextlib.closing(sqlite3.connect(p)) as con:
                con.execute('DELETE FROM messages')
                con.commit()
            new = archive.snapshot()
            p.unlink()
            for snap, expected in [(old,1),(new,0)]:
                with contextlib.closing(sqlite3.connect(snap/rel)) as con:
                    self.assertEqual(con.execute('SELECT count(*) FROM messages').fetchone()[0],expected)
            with self.assertRaises(RuntimeError):
                archive.snapshot()


if __name__ == '__main__':
    unittest.main()
