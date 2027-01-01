'use strict';
// 卡片上的电视：电脑收电视台的直播，转成卡片能放的小画面和声音，按正常速度推给它。
// 声音走在画面前面一点：卡片先攒着声音，画面到了它该出现的时间再画。画面格式见 device-video3.js，旧固件的见 device-video.js。
const video = require('./device-video');
const video3 = require('./device-video3');
const live = require('./device-live');
const moment = require('./device-tv-moment');
const habits = require('./device-tv-habits');
const mine = require('./device-tv-channels');

const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const RATE = 16000;
const LEAD_MS = 1100;              // 声音比画面早这么多到（卡片攒 0.8 秒才开始放）
const AHEAD_MS = 2500;             // 总共最多比正常速度多推这么多，网络抖一下时用
const STALL_MS = 25000;
const AUDIO_STEP = RATE * 2 / 10;  // 0.1 秒
// 画质：每秒几幅、画面每秒多少字节。网络跟不上时卡片会自己降一档重新要。
const LEVELS = [{ fps: 6, bytes: 16000 }, { fps: 8, bytes: 32000 }, { fps: 10, bytes: 55000 }, { fps: 12, bytes: 80000 }];
// 固件 1.14 起（v=2）：每隔 every 幅取一幅，间隔才均匀（25 幅取成 8 幅会一顿一顿）；在动的地方用粗略的格子，见 device-video.js。
const LEVELS2 = [{ every: 3, bytes: 18000 }, { every: 2, bytes: 34000 }, { every: 2, bytes: 52000 }, { every: 2, bytes: 76000 }];

// 固件 1.15 起（v=3）：卡片记得上一幅，见 device-video3.js。
const LEVELS3 = [{ every: 3, bytes: 20000 }, { every: 2, bytes: 36000 }, { every: 2, bytes: 52000 }, { every: 2, bytes: 72000 }];

// 网页版卡片（v=5）：每一幅都是高清 JPEG，浏览器自己解。不放大，最宽到 width；q 越小越清楚。家里网络用最高一档，每秒 1～2 MB；从外面打开卡了会自己降。
const LEVELS5 = [{ width: 480, q: 9, every: 2 }, { width: 640, q: 6, every: 1 }, { width: 960, q: 5, every: 1 }, { width: 1280, q: 6, every: 1 }];

// 自带的频道表：各电视台自己公开的直播地址；最后一项是每秒几幅，没写就是 25。每个账号可以在网页上改自己的，见 device-tv-channels.js。
const CHANNELS = [
    ['gzzh', '广州综合', 'https://tencentplaybusiness.gztv.com/live/zonghes.m3u8'],
    ['dgxw', '东莞新闻综合', 'http://stream.sun0769.com/dgrtv1/mp4tv1_1500.flv'],
    ['hebxw', '哈尔滨新闻综合', 'http://livenew.bingchengxinwen.cn/xwzh_sd/sd/live.m3u8'],
    ['hebsh', '哈尔滨生活', 'http://livenew.bingchengxinwen.cn/shpd_sd/sd/live.m3u8'],
    ['lzxw', '兰州新闻综合', 'https://liveplus.lzr.com.cn/xwzh/HD/live.m3u8'],
    ['lzwl', '兰州文旅', 'https://liveplus.lzr.com.cn/wlpd/HD/live.m3u8'],
    ['yczh', '宜昌综合', 'https://liveplay.ycrmt.cn/sxgd/zhpd.m3u8'],
    ['ycly', '宜昌旅游生活', 'https://liveplay.ycrmt.cn/sxgd/lysh.m3u8'],
    ['cfxw', '赤峰新闻综合', 'http://play1-qk.nmtv.cn/live/1735546697341033.m3u8'],
    ['cxxw', '楚雄新闻综合', 'http://hwapi.yntv.net/ew265l/848y54.m3u8'],
    ['bctv', '白城电视台', 'https://stream2.jlntv.cn/baicheng1/sd/live.m3u8'],
    ['sptv', '四平电视台', 'http://stream2.jlntv.cn/sptv/sd/live.m3u8'],
    ['cgtn', 'CGTN 英语', 'https://english-livetx.cgtn.com/hls/yypdyyctzb_hd.m3u8'],
    ['cgtnd', 'CGTN 纪录', 'https://english-livetx.cgtn.com/hls/yypdjlctzb_hd.m3u8'],
    ['nhk', 'NHK World', 'https://masterpl.hls.nhkworld.jp/hls/w/live/smarttv.m3u8', 30],
    ['dw', '德国之声', 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8'],
    ['f24', 'France 24', 'https://live.france24.com/hls/live/2037218-b/F24_EN_HI_HLS/master_500.m3u8'],
    ['cna', '亚洲新闻台', 'https://d2e1asnsl7br7b.cloudfront.net/7782e205e72f43aeb4a48ec97f66ebbe/index.m3u8'],
];
const text = channels => channels.map(([id, name]) => `${id}\t${name}\n`).join('');
const list = () => text(CHANNELS);
/** 这个账号的频道表；读不出来时用自带的，电视照样能看。 */
const settings = username => mine.load(username).catch(error => {
    console.warn('[device] tv channels unreadable:', error.message);
    return { often: true, channels: CHANNELS };
});
/** 常看的排在前面。固件 1.16 起才要这个：旧的只记得上次看的是第几个。 */
async function listFor(owner, { channels, often } = { channels: CHANNELS, often: true }) {
    const ids = await habits.order(owner, channels.map(([id]) => id), { often });
    return text(ids.map(id => channel(id, channels)));
}
/** 卡片的频道表里前后 count 个。 */
function near(owner, id, count, channels = CHANNELS) {
    const all = channels.map(item => item[0]), last = habits.lastOrder(owner)?.filter(item => all.includes(item));
    const ids = last?.includes(id) ? last : all;       // 网页上刚删的、刚加的
    return live.around(ids.length, ids.indexOf(id), count).map(n => all.indexOf(ids[n]));
}
const channel = (id, channels = CHANNELS) => channels.find(item => item[0] === id);
const levelOf = (value, version, base) => {
    const at = /^[0-3]$/.test(value || '') ? Number(value) : 1;
    if (version === 5) { const { every, ...hd } = LEVELS5[at]; return { fps: base / every, filter: `${base}/${every}`, hd }; }
    if (version < 2) return { ...LEVELS[at], filter: String(LEVELS[at].fps) };
    const { every, bytes } = (version < 3 ? LEVELS2 : LEVELS3)[at];
    return { fps: base / every, bytes, filter: `${base}/${every}`, whole: version >= 4 };
};

const FILTER = filter => `scale=w='iw*sar':h=ih,scale=${video.W}:180:force_original_aspect_ratio=decrease:force_divisible_by=2:out_color_matrix=bt601:out_range=full:flags=area,`
    + `pad=${video.W}:180:(ow-iw)/2:(oh-ih)/2,crop=${video.W}:${video.H},setsar=1,fps=${filter}:start_time=0,format=yuvj420p`;

// 固件 1.18 起（v=4）：4:3 的画面也装满整幅，由卡片按原来的比例摆，或者铺满屏幕（固件的 main/tv_fit.h）。清楚一些，换摆法也不用等这边。
const NARROW = [1.2, 1.46];
const FILTER4 = filter => {
    const narrow = `gt(iw/ih,${NARROW[0]})*lt(iw/ih,${NARROW[1]})`;
    return `scale=w='iw*sar':h=ih,setsar=1,scale=w='if(${narrow},${video.W},min(${video.W},trunc(90*iw/ih)*2))':h='if(${narrow},180,min(180,trunc(${video.W}/2*ih/iw)*2))':out_color_matrix=bt601:out_range=full:flags=area,`
        + `pad=${video.W}:180:(ow-iw)/2:(oh-ih)/2,crop=${video.W}:${video.H},setsar=1,fps=${filter}:start_time=0,format=yuvj420p`;
};
/** 高清的：只在比 width 宽时缩小，比例不变。 */
const FILTER5 = (filter, width) => `scale='iw*sar':ih,scale='min(${width},iw)':-2:out_range=full:flags=bicubic,setsar=1,fps=${filter}:start_time=0,format=yuvj420p`;
/** JPEG 的宽高（留着的清楚画面是按原来的比例存的）。 */
function jpegSize(jpeg) {
    for (let at = 2; at + 9 < jpeg.length && jpeg[at] === 0xFF; at += 2 + jpeg.readUInt16BE(at + 2)) {
        if (jpeg[at + 1] >= 0xC0 && jpeg[at + 1] <= 0xC2) return [jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)];
    }
    return null;
}
const isNarrow = jpeg => { const size = jpegSize(jpeg), aspect = size ? size[0] / size[1] : 0; return aspect > NARROW[0] && aspect < NARROW[1]; };
/** 对卡片说的话：只有包头，量化系数是 0。ms = 从哪一刻起，0 = 马上。 */
function note(ms, { narrow, slow }) {
    const packet = Buffer.alloc(7);
    packet.writeUInt32LE(ms, 0);
    packet[5] = (narrow ? 1 : 0) | (slow ? 2 : 0);
    return packet;
}
/** 高清画面的包头：时间，量化系数写 1。 */
function picture(ms) {
    const head = Buffer.alloc(7);
    head.writeUInt32LE(ms, 0);
    head[4] = 1;
    return head;
}
const OPEN_MS = 5000;                 // 打开这么久还没有内容，也告诉卡片是电视台慢
const SLOW_MS = 300, EASY_MS = 800;   // 卡片手里只剩这么多、电视台还没送来 = 是电视台慢；又攒到这么多 = 好了

/** 收一个台。input 只在测试里换。 */
function open(ffmpeg, url, { fps, filter, whole, hd }, input) {
    const source = input || ['-protocol_whitelist', 'http,https,tcp,tls,crypto,hls', '-rw_timeout', '15000000', '-i', url];
    return live.openSource(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-threads', '1', ...source,   // 单线程解码：够快，内存省一半
        '-map', '0:v:0', ...(hd ? ['-vf', FILTER5(filter, hd.width), '-c:v', 'mjpeg', '-q:v', String(hd.q), '-f', 'image2pipe'] : ['-vf', (whole ? FILTER4 : FILTER)(filter), '-f', 'rawvideo']), 'pipe:1',
        '-map', input ? '1:a:0' : '0:a:0', '-af', 'aresample=async=1000:first_pts=0,highpass=f=120,alimiter=limit=0.9', '-ar', String(RATE), '-ac', '1', '-f', 's16le', 'pipe:3',
        '-map', '0:v:0', '-vf', moment.SHOT_FILTER, '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', `pipe:${moment.SHOTS.fd}`],
    [hd ? { fd: 1, stepMs: 1000 / fps, most: 6 * 1024 * 1024 } : { fd: 1, size: video.FRAME_BYTES, stepMs: 1000 / fps, most: video.FRAME_BYTES * fps * 4 }, { fd: 3, size: AUDIO_STEP, stepMs: 100, most: RATE * 2 * 4 }], moment.SHOTS);
}

/**
 * 一直放到 signal 中止；台停了或收不到时抛错。out.write('V', 包) 发画面，out.musicAudio 发声音。
 * channels = 这个账号的频道表。version = 卡片认得的画面格式（2 有粗略的格子，3 记得上一幅，4 自己摆画面，5 是网页要的高清 JPEG）。owner = 哪张卡片：给了就提前收好前后的台（见 device-live.js）。
 */
async function play({ id, channels = CHANNELS, level, version = 1, signal, out, input, owner, heard, pool = live.pool, now = Date.now }, ffmpeg = require('./device-music').ffmpegPath()) {
    const at = channels.findIndex(item => item[0] === id);
    if (at < 0 && !input) throw failure(404, 'CHANNEL_UNKNOWN', '没有这个频道');
    if (!ffmpeg) throw failure(503, 'MUSIC_NO_FFMPEG', '电脑上没有装 ffmpeg，放不了电视');
    const rate = n => levelOf(level, version, channels[n]?.[3] || 25);
    const { fps, bytes, whole, hd } = rate(at);
    const opened = now();
    let last = opened;
    const one = n => [`tv:${channels[n][0]}:${rate(n).filter}${rate(n).whole ? ':4' : ''}${rate(n).hd ? `:5:${rate(n).hd.width}` : ''}`, () => open(ffmpeg, channels[n][2], rate(n))];
    const { source, end } = owner && !input
        ? pool.play(owner, ...one(at), count => near(owner, id, count, channels).map(one), () => Boolean(started) && now() - last < 3000)
        : (own => ({ source: own, end: () => own.close() }))(open(ffmpeg, channels[at]?.[2], rate(at), input));
    const [pictures, sound] = source.outs;
    // 提前收着的从现在的位置接着放：画面的时间从第一块声音算起
    const origin = sound.ms;
    const seen = owner ? moment.follow(owner, { name: channels[at]?.[1] || id, source, origin }) : null;
    let wake = () => {};
    const poke = () => wake();
    pictures.onData(poke);
    sound.onData(poke);
    signal?.addEventListener('abort', poke, { once: true });
    const encode = hd ? (jpeg, ms) => [Buffer.concat([picture(ms), jpeg])] : version >= 3 ? video3.createMotionEncoder({ bytesPerFrame: bytes / fps }) : video.createVideoEncoder({ bytesPerFrame: bytes / fps, coarse: version === 2 });
    let started = 0, frames = 0, problem = '';
    const told = { narrow: false, slow: false };
    let shot = null, clock = 0;       // clock：卡片从什么时候起一直在放（攒够 0.8 秒才开始，断过就往后挪）
    const lead = soundMs => { clock = Math.max(clock, now() - soundMs); return soundMs - (now() - clock); };
    const tell = async (ms, news) => {
        if (!(whole || hd) || Object.keys(news).every(key => told[key] === news[key])) return;
        await out.write('V', note(ms, Object.assign(told, news)));
    };
    try {
        while (!signal?.aborted) {
            while (pictures.ready && Math.round(pictures.ms - origin) < 0) pictures.take();
            // 下一个该发的：声音领先画面不到 LEAD_MS 时先发声音
            const pictureMs = Math.max(0, Math.round(pictures.ms - origin)), soundMs = sound.ms - origin;
            const wantSound = soundMs < pictureMs + LEAD_MS, from = wantSound ? sound : pictures;
            const early = started ? (wantSound ? soundMs - LEAD_MS : pictureMs) - (now() - started) - (AHEAD_MS - LEAD_MS) : 0;
            // 第一幅等一等清楚画面：先知道原来的比例，卡片才不会先摆错
            const hold = whole && !wantSound && !frames && !source.shots.length && now() - opened < 1500;
            if (from.ready && early <= 0 && !hold) {
                started ||= now();
                last = now();
                if (wantSound) {
                    if (!clock && soundMs >= 800) clock = now();
                    if (clock && told.slow && lead(soundMs) > EASY_MS) await tell(0, { slow: false });
                    const pcm = from.take();
                    seen?.sound(soundMs, pcm);
                    await out.musicAudio(pcm);
                    heard?.(soundMs, pcm);
                }
                else {
                    frames++;
                    const near = whole && source.shots.findLast(item => item.ms <= pictures.ms);
                    if (near && near !== shot) await tell(pictureMs, { narrow: isNarrow((shot = near).jpeg) });
                    for (const packet of encode(from.take(), pictureMs)) await out.write('V', packet);
                }
                continue;
            }
            if (!from.ready && from.ended) break;
            if (!from.ready && (clock ? lead(soundMs) < SLOW_MS : !started && now() - opened > OPEN_MS)) await tell(0, { slow: true });
            if (now() - last > STALL_MS) { problem = '收不到新的内容'; break; }
            await new Promise(resolve => {
                const timer = setTimeout(resolve, hold ? 40 : from.ready ? Math.min(early, 200) : 500);
                wake = () => { if (from.ready && early > 0 && !signal?.aborted) return; clearTimeout(timer); resolve(); };
            });
            wake = () => {};
        }
    } finally {
        signal?.removeEventListener('abort', poke);
        seen?.end();
        if (owner && at >= 0 && started) habits.watched(owner, id, last - started);
        end(Boolean(signal?.aborted) && now() - last < 5000);
    }
    if (signal?.aborted) return;
    await source.closed;
    throw new Error(`电视断了：${(problem || source.problem.trim()).slice(0, 200) || `${frames} 幅后结束`}`);
}

module.exports = { play, settings, list, listFor, near, channel, CHANNELS, LEVELS, RATE, LEAD_MS };
