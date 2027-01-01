'use strict';
// 卡片小应用用的数据和声音：天气、电台、白噪音、日历、世界时钟、单词、古诗。
// 给卡片的都是一行行用制表符分开的文字，格式写在固件仓库 apps/ 里各应用的开头。
const live = require('./device-live');
const WORDS = require('./device-app-words.json');
const POEMS = require('./device-app-poems.json');

const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const RATE = 24000;
const RADIO_AHEAD_MS = 5000;
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const wrap = (index, count) => ((Math.trunc(Number(index)) || 0) % count + count) % count;

// ---------- 天气（open-meteo.com，免费，不用注册） ----------

const CITIES = [
    ['北京', 39.90, 116.41, 'Asia/Shanghai'], ['上海', 31.23, 121.47, 'Asia/Shanghai'], ['广州', 23.13, 113.26, 'Asia/Shanghai'], ['深圳', 22.54, 114.06, 'Asia/Shanghai'],
    ['杭州', 30.27, 120.16, 'Asia/Shanghai'], ['南京', 32.06, 118.80, 'Asia/Shanghai'], ['成都', 30.57, 104.07, 'Asia/Shanghai'], ['重庆', 29.56, 106.55, 'Asia/Shanghai'],
    ['武汉', 30.59, 114.31, 'Asia/Shanghai'], ['西安', 34.34, 108.94, 'Asia/Shanghai'], ['长沙', 28.23, 112.94, 'Asia/Shanghai'], ['郑州', 34.75, 113.63, 'Asia/Shanghai'],
    ['济南', 36.65, 117.12, 'Asia/Shanghai'], ['青岛', 36.07, 120.38, 'Asia/Shanghai'], ['天津', 39.13, 117.20, 'Asia/Shanghai'], ['沈阳', 41.80, 123.43, 'Asia/Shanghai'],
    ['哈尔滨', 45.80, 126.53, 'Asia/Shanghai'], ['昆明', 25.04, 102.71, 'Asia/Shanghai'], ['厦门', 24.48, 118.09, 'Asia/Shanghai'], ['兰州', 36.06, 103.83, 'Asia/Shanghai'],
    ['乌鲁木齐', 43.83, 87.62, 'Asia/Shanghai'], ['香港', 22.32, 114.17, 'Asia/Hong_Kong'], ['台北', 25.03, 121.57, 'Asia/Taipei'], ['东京', 35.68, 139.69, 'Asia/Tokyo'],
    ['首尔', 37.57, 126.98, 'Asia/Seoul'], ['新加坡', 1.35, 103.82, 'Asia/Singapore'], ['曼谷', 13.76, 100.50, 'Asia/Bangkok'], ['迪拜', 25.20, 55.27, 'Asia/Dubai'],
    ['利雅得', 24.71, 46.68, 'Asia/Riyadh'], ['开罗', 30.04, 31.24, 'Africa/Cairo'], ['伊斯坦布尔', 41.01, 28.98, 'Europe/Istanbul'], ['莫斯科', 55.76, 37.62, 'Europe/Moscow'],
    ['巴黎', 48.86, 2.35, 'Europe/Paris'], ['伦敦', 51.51, -0.13, 'Europe/London'], ['纽约', 40.71, -74.01, 'America/New_York'], ['洛杉矶', 34.05, -118.24, 'America/Los_Angeles'],
    ['悉尼', -33.87, 151.21, 'Australia/Sydney'],
];
/** 电脑所在时区的城市排在最前面。 */
const cities = (zone = localZone()) => [...CITIES.filter(city => city[3] === zone), ...CITIES.filter(city => city[3] !== zone)];
/** WMO 天气代码 → [图标编号, 文字]。图标：0 晴 1 多云 2 阴 3 雾 4 雨 5 雪 6 雷 */
function sky(code) {
    if (code === 0) return [0, '晴'];
    if (code <= 2) return [1, code === 1 ? '晴间多云' : '多云'];
    if (code === 3) return [2, '阴'];
    if (code === 45 || code === 48) return [3, '雾'];
    if (code >= 51 && code <= 57) return [4, '毛毛雨'];
    if (code >= 61 && code <= 67) return [4, code === 61 ? '小雨' : code === 63 ? '中雨' : code === 65 ? '大雨' : '冻雨'];
    if (code >= 71 && code <= 77) return [5, code === 71 ? '小雪' : code === 75 ? '大雪' : '雪'];
    if (code >= 80 && code <= 82) return [4, code === 82 ? '暴雨' : '阵雨'];
    if (code === 85 || code === 86) return [5, '阵雪'];
    return code >= 95 ? [6, '雷雨'] : [2, '阴'];
}
const weekday = date => ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(`${date}T12:00:00Z`).getUTCDay()];

const WEATHER_MS = 15 * 60 * 1000;
const forecasts = new Map();   // 城市 → { at, text }
async function weather({ city }, { fetcher = fetch, now = Date.now(), zone } = {}) {
    const list = cities(zone), index = wrap(city, list.length);
    const [name, latitude, longitude] = list[index];
    const saved = forecasts.get(name);
    const head = time => `${name}\t${time}\t${list.length}\t${index}\n`;
    if (saved && now - saved.at < WEATHER_MS) return head(saved.time) + saved.text;
    const query = new URLSearchParams({ latitude, longitude, timezone: 'auto', forecast_days: 4, current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m', daily: 'weather_code,temperature_2m_min,temperature_2m_max,precipitation_probability_max' });
    let data;
    try {
        const response = await fetcher(`https://api.open-meteo.com/v1/forecast?${query}`, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        data = await response.json();
    } catch (error) {
        if (saved) return head(saved.time) + saved.text;   // 没问到就先给上一次的，卡片上写着是几点的
        throw failure(502, 'WEATHER_UNAVAILABLE', `天气没有取到：${error.message}`);
    }
    const round = value => Math.round(Number(value) || 0);
    const { current, daily } = data;
    const [icon, words] = sky(current.weather_code);
    const lines = [[`${round(current.temperature_2m)}°`, icon, words, round(current.apparent_temperature), round(current.relative_humidity_2m), round(current.wind_speed_10m)]];
    daily.time.slice(0, 4).forEach((date, i) => {
        const [kind, says] = sky(daily.weather_code[i]);
        lines.push([i ? weekday(date) : '今天', kind, says, round(daily.temperature_2m_min[i]), round(daily.temperature_2m_max[i]), round(daily.precipitation_probability_max?.[i])]);
    });
    const text = lines.map(line => line.join('\t')).join('\n') + '\n';
    const time = String(current.time).slice(11, 16);
    forecasts.set(name, { at: now, time, text });
    return head(time) + text;
}

// ---------- 电台：各台自己公开的直播地址 ----------

// 编号、台名、哪里、类型（n 新闻谈话，m 流行，r 摇滚和电子，j 爵士，c 古典和安静的；卡片按它画声波）、网址。
// 都是各台自己公开的直播；收不到时用 ffmpeg 试一下网址，多半是换了。
const STATIONS = [
    ['zgzs', '中国之声', '中国', 'n', 'https://ngcdn001.cnr.cn/live/zgzs/index.m3u8'],
    ['jjzs', '经济之声', '中国', 'n', 'https://ngcdn001.cnr.cn/live/jjzs/index.m3u8'],
    ['yyzs', '音乐之声', '中国', 'm', 'https://ngcdn001.cnr.cn/live/yyzs/index.m3u8'],
    ['dszs', '经典音乐广播', '中国', 'c', 'http://ngcdn001.cnr.cn/live/dszs/index.m3u8'],
    ['wyzs', '文艺之声', '中国', 'c', 'https://ngcdn001.cnr.cn/live/wyzs/index.m3u8'],
    ['lnzs', '老年之声', '中国', 'n', 'https://ngcdn001.cnr.cn/live/lnzs/index.m3u8'],
    ['jtgb', '交通广播', '中国', 'n', 'https://ngcdn002.cnr.cn/live/gsgljtgb/index.m3u8'],
    ['hqzx', '环球资讯', '中国', 'n', 'http://sk.cri.cn/905.m3u8'],
    ['cri', '环球广播', '中国', 'n', 'http://sk.cri.cn/hyhq.m3u8'],
    ['en', '英语广播', '中国', 'n', 'https://sk.cri.cn/am846.m3u8'],
    ['cctv13', '央视新闻', '中国', 'n', 'https://piccpndali.v.myalicdn.com/audio/cctv13_2.m3u8'],
    ['cctv4', '央视中文国际', '中国', 'n', 'https://piccpndali.v.myalicdn.com/audio/cctv4_2.m3u8'],
    ['cctv1', '央视综合', '中国', 'n', 'https://piccpndali.v.myalicdn.com/audio/cctv1_2.m3u8'],
    ['cctv2', '央视财经', '中国', 'n', 'https://piccpndali.v.myalicdn.com/audio/cctv2_2.m3u8'],
    ['bjyy', '北京音乐广播', '中国', 'm', 'https://brtv-radiolive.rbc.cn/alive/fm974.m3u8'],
    ['bjxw', '北京新闻广播', '中国', 'n', 'https://brtv-radiolive.rbc.cn/alive/fm1006.m3u8'],
    ['bjwy', '北京文艺广播', '中国', 'c', 'https://brtv-radiolive.rbc.cn/alive/fm876.m3u8'],
    ['asia', '亚洲音乐台', '中国', 'm', 'https://live.xmcdn.com/live/764/64.m3u8'],
    ['rthk1', '香港电台第一台', '香港', 'n', 'https://rthkradio1-live.akamaized.net/hls/live/2035313/radio1/master.m3u8'],
    ['rthk2', '香港电台第二台', '香港', 'm', 'https://rthkradio2-live.akamaized.net/hls/live/2040078/radio2/master.m3u8'],
    ['rthk3', 'RTHK Radio 3', '香港', 'n', 'https://rthkradio3-live.akamaized.net/hls/live/2040079/radio3/master.m3u8'],
    ['rthk4', 'RTHK Radio 4', '香港', 'c', 'https://rthkradio4-live.akamaized.net/hls/live/2040080/radio4/master.m3u8'],
    ['icrt', 'ICRT', '台湾', 'm', 'https://n27a-eu.rcs.revma.com/nkdfurztxp3vv'],
    ['cap958', 'Capital 958 城市频道', '新加坡', 'n', 'https://playerservices.streamtheworld.com/api/livestream-redirect/CAPITAL958FM_PREM.aac'],
    ['cna938', 'CNA938', '新加坡', 'n', 'https://playerservices.streamtheworld.com/api/livestream-redirect/938NOW_PREM.aac'],
    ['nhk', 'NHK World', '日本', 'n', 'https://masterpl.hls.nhkworld.jp/hls/r1/live/master.m3u8'],
    ['jpop', 'J-Pop Powerplay', '日本', 'm', 'https://kathy.torontocast.com:3060/;?shoutcast'],
    ['rficn', 'RFI 中文', '法国', 'n', 'https://rfienchinois64k.ice.infomaniak.ch/rfienchinois-64.mp3'],
    ['bbcws', 'BBC World Service', '英国', 'n', 'http://stream.live.vc.bbcmedia.co.uk/bbc_world_service'],
    ['bbc1', 'BBC Radio 1', '英国', 'm', 'http://as-hls-ww-live.akamaized.net/pool_01505109/live/ww/bbc_radio_one/bbc_radio_one.isml/bbc_radio_one-audio%3d96000.norewind.m3u8'],
    ['bbc1x', 'BBC Radio 1Xtra', '英国', 'r', 'http://as-hls-ww-live.akamaized.net/pool_92079267/live/ww/bbc_1xtra/bbc_1xtra.isml/bbc_1xtra-audio%3d96000.norewind.m3u8'],
    ['bbc2', 'BBC Radio 2', '英国', 'm', 'http://as-hls-ww-live.akamaized.net/pool_74208725/live/ww/bbc_radio_two/bbc_radio_two.isml/bbc_radio_two-audio%3d96000.norewind.m3u8'],
    ['bbc3', 'BBC Radio 3', '英国', 'c', 'http://as-hls-ww-live.akamaized.net/pool_23461179/live/ww/bbc_radio_three/bbc_radio_three.isml/bbc_radio_three-audio%3d96000.norewind.m3u8'],
    ['bbc4', 'BBC Radio 4', '英国', 'n', 'http://as-hls-ww-live.akamaized.net/pool_55057080/live/ww/bbc_radio_fourfm/bbc_radio_fourfm.isml/bbc_radio_fourfm-audio%3d96000.norewind.m3u8'],
    ['bbc5', 'BBC Radio 5 Live', '英国', 'n', 'http://as-hls-ww-live.akamaized.net/pool_89021708/live/ww/bbc_radio_five_live/bbc_radio_five_live.isml/bbc_radio_five_live-audio%3d96000.norewind.m3u8'],
    ['bbc6', 'BBC Radio 6 Music', '英国', 'r', 'http://as-hls-ww-live.akamaized.net/pool_81827798/live/ww/bbc_6music/bbc_6music.isml/bbc_6music-audio%3d96000.norewind.m3u8'],
    ['bbcasia', 'BBC Asian Network', '英国', 'm', 'http://as-hls-ww-live.akamaized.net/pool_22108647/live/ww/bbc_asian_network/bbc_asian_network.isml/bbc_asian_network-audio%3d96000.norewind.m3u8'],
    ['classicfm', 'Classic FM', '英国', 'c', 'https://media-ssl.musicradio.com/ClassicFM'],
    ['capital', 'Capital FM', '英国', 'm', 'https://media-ssl.musicradio.com/CapitalUK'],
    ['heart', 'Heart', '英国', 'm', 'https://media-ssl.musicradio.com/HeartUK'],
    ['smooth', 'Smooth Radio', '英国', 'm', 'https://media-ssl.musicradio.com/SmoothUK'],
    ['lbc', 'LBC News', '英国', 'n', 'https://media-ssl.musicradio.com/LBCUK'],
    ['virgin', 'Virgin Radio UK', '英国', 'r', 'https://radio.virginradio.co.uk/stream'],
    ['talksport', 'talkSPORT', '英国', 'n', 'https://radio.talksport.com/stream'],
    ['npr', 'NPR', '美国', 'n', 'https://npr-ice.streamguys1.com/live.mp3'],
    ['wnyc', 'WNYC 纽约', '美国', 'n', 'https://fm939.wnyc.org/wnycfm'],
    ['wqxr', 'WQXR 纽约古典', '美国', 'c', 'https://stream.wqxr.org/wqxr'],
    ['bloomberg', 'Bloomberg Radio', '美国', 'n', 'http://18853.live.streamtheworld.com/WBBRAMAAC_SC'],
    ['kiis', 'KIIS FM 洛杉矶', '美国', 'm', 'https://stream.revma.ihrhls.com/zc185'],
    ['z100', 'Z100 纽约', '美国', 'm', 'http://stream.revma.ihrhls.com/zc1469'],
    ['kexp', 'KEXP 西雅图', '美国', 'r', 'https://kexp.streamguys1.com/kexp160.aac'],
    ['kcrw', 'KCRW 洛杉矶', '美国', 'm', 'https://streams.kcrw.com/kcrw_aac'],
    ['jazz24', 'Jazz24', '美国', 'j', 'https://knkx-live-a.edge.audiocdn.com/6285_128k'],
    ['paradise', 'Radio Paradise', '美国', 'r', 'https://stream.radioparadise.com/mp3-128'],
    ['groove', 'SomaFM Groove Salad', '美国', 'r', 'https://ice1.somafm.com/groovesalad-128-mp3'],
    ['drone', 'SomaFM Drone Zone', '美国', 'c', 'https://ice1.somafm.com/dronezone-128-mp3'],
    ['fip', 'FIP', '法国', 'j', 'https://icecast.radiofrance.fr/fip-midfi.mp3'],
    ['fipjazz', 'FIP Jazz', '法国', 'j', 'https://icecast.radiofrance.fr/fipjazz-midfi.mp3'],
    ['inter', 'France Inter', '法国', 'n', 'https://icecast.radiofrance.fr/franceinter-midfi.mp3'],
    ['franceinfo', 'franceinfo', '法国', 'n', 'https://icecast.radiofrance.fr/franceinfo-midfi.mp3'],
    ['francemus', 'France Musique', '法国', 'c', 'https://icecast.radiofrance.fr/francemusique-midfi.mp3'],
    ['nrj', 'NRJ', '法国', 'm', 'https://streaming.nrjaudio.fm/oumvmk8fnozc'],
    ['rfi', 'RFI Monde', '法国', 'n', 'https://rfimonde64k.ice.infomaniak.ch/rfimonde-64.mp3'],
    ['dlf', 'Deutschlandfunk', '德国', 'n', 'https://st01.sslstream.dlf.de/dlf/01/128/mp3/stream.mp3'],
    ['klassik', 'Klassik Radio', '德国', 'c', 'https://live.streams.klassikradio.de/klassikradio-deutschland/stream/mp3'],
    ['rockant', 'Rock Antenne', '德国', 'r', 'http://stream.rockantenne.de/alternative'],
    ['swclassic', 'Radio Swiss Classic', '瑞士', 'c', 'https://stream.srg-ssr.ch/m/rsc_de/mp3_128'],
    ['swjazz', 'Radio Swiss Jazz', '瑞士', 'j', 'https://stream.srg-ssr.ch/m/rsj/mp3_128'],
    ['swpop', 'Radio Swiss Pop', '瑞士', 'm', 'https://stream.srg-ssr.ch/m/rsp/mp3_128'],
    ['rai1', 'Rai Radio 1', '意大利', 'n', 'https://icestreaming.rai.it/1.mp3'],
    ['rmc', 'Radio Monte Carlo', '意大利', 'm', 'https://icy.unitedradio.it/RMC.aac'],
    ['venice', 'Venice Classic Radio', '意大利', 'c', 'https://uk2.streamingpulse.com/ssl/vcr2'],
    ['rneclas', 'Radio Clásica', '西班牙', 'c', 'https://dispatcher.rndfnk.com/crtve/rnerc/main/mp3/high'],
    ['ibiza', 'Ibiza Global Radio', '西班牙', 'r', 'https://listenssl.ibizaglobalradio.com:8024/ibizaglobalradio.mp3'],
    ['triplej', 'triple j', '澳大利亚', 'r', 'https://mediaserviceslive.akamaized.net/hls/live/2038308/triplejnsw/index.m3u8'],
    ['abcclas', 'ABC Classic', '澳大利亚', 'c', 'https://mediaserviceslive.akamaized.net/hls/live/2038316/classicfmnsw/index.m3u8'],
    ['abcnews', 'ABC NewsRadio', '澳大利亚', 'n', 'http://abc.streamguys1.com/live/newsradio/icecast.audio'],
    ['rnz', 'RNZ National', '新西兰', 'n', 'https://stream-ice.radionz.co.nz/national_aac64'],
    ['aljazeera', 'Al Jazeera English', '卡塔尔', 'n', 'https://live-hls-web-aje-gcp.thehlive.com/VOICE-AJE/index.m3u8'],
    ['nilefm', 'Nile FM 开罗', '埃及', 'm', 'https://audio.nrpstream.com/listen/nile_fm/radio.mp3'],
    ['quran', '古兰经广播 开罗', '埃及', 'c', 'http://n12.radiojar.com/8s5u5tpdtwzuv'],
];
const KINDS = { n: '新闻谈话', m: '流行', r: '摇滚电子', j: '爵士', c: '古典文艺' };
const radioList = () => STATIONS.map(([id, name, place, kind]) => `${id}\t${name}\t${place} · ${KINDS[kind]}\t${kind}\n`).join('');
const station = id => STATIONS.find(item => item[0] === id);
const radioChannels = () => STATIONS.map(([id, name, , , url]) => ({ id, name, hls: /\.m3u8(?:$|\?)/i.test(url) }));

/** 边收边转成 24 kHz 单声道，各台的响度拉到差不多；电台断了自己重连，直到设备走开。 */
async function radio({ id, signal, onPcm, owner, pool = live.pool }, ffmpeg = require('./device-music').ffmpegPath()) {
    const at = STATIONS.findIndex(item => item[0] === id);
    if (at < 0) throw failure(404, 'STATION_UNKNOWN', '没有这个电台');
    if (!ffmpeg) throw failure(503, 'MUSIC_NO_FFMPEG', '电脑上没有装 ffmpeg，放不了电台');
    const one = n => [`radio:${STATIONS[n][0]}`, () => live.openSource(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'http,https,tcp,tls,crypto,hls', '-rw_timeout', '10000000',
        '-i', STATIONS[n][4], '-vn', '-af', 'highpass=f=120,dynaudnorm=f=300:g=7:m=5:p=0.9,alimiter=limit=0.9', '-ar', String(RATE), '-ac', '1', '-f', 's16le', 'pipe:1'], [{ fd: 1, size: RATE / 5, stepMs: 100, most: RATE * 2 * 10 }])];
    const [key, open] = one(at);
    const { source, end } = owner ? pool.play(owner, key, open, count => live.around(STATIONS.length, at, count).map(one), () => blocks > 0) : (own => ({ source: own, end: () => own.close() }))(open());
    const [sound] = source.outs;
    const origin = sound.ms;
    let wake = () => {}, blocks = 0, started = 0;
    const poke = () => wake();
    sound.onData(poke);
    signal?.addEventListener('abort', poke, { once: true });
    try {
        while (!signal?.aborted) {
            // 最多比正常速度多推 RADIO_AHEAD_MS：剩下的留着，换走再换回来时马上有得放
            const early = started ? sound.ms - origin - (Date.now() - started) - RADIO_AHEAD_MS : 0;
            if (sound.ready && early <= 0) { started ||= Date.now(); await onPcm(sound.take()); blocks++; continue; }
            if (!sound.ready && sound.ended) break;
            const waiting = !sound.ready;
            await new Promise(resolve => {
                const timer = waiting ? null : setTimeout(resolve, early);
                wake = () => { if (waiting || signal?.aborted) { clearTimeout(timer); resolve(); } };
            });
        }
    } finally {
        signal?.removeEventListener('abort', poke);
        end(Boolean(signal?.aborted) && !sound.ended);
    }
    if (signal?.aborted) return;
    await source.closed;
    throw new Error(`电台断了：${source.problem.trim().slice(0, 200) || `${blocks / 10} 秒后结束`}`);
}

// ---------- 白噪音：现算，不会重复 ----------

const NOISES = ['rain', 'sea', 'wind', 'stream', 'pink', 'brown'];
/** 返回每次给出 n 个采样（-1..1）的函数。 */
function createNoise(kind, random = Math.random) {
    const white = () => random() * 2 - 1;
    const p = [0, 0, 0, 0, 0, 0, 0];
    const pink = () => {   // Paul Kellet 的近似
        const w = white();
        p[0] = 0.99886 * p[0] + w * 0.0555179; p[1] = 0.99332 * p[1] + w * 0.0750759; p[2] = 0.969 * p[2] + w * 0.153852;
        p[3] = 0.8665 * p[3] + w * 0.3104856; p[4] = 0.55 * p[4] + w * 0.5329522; p[5] = -0.7616 * p[5] - w * 0.016898;
        const out = p[0] + p[1] + p[2] + p[3] + p[4] + p[5] + p[6] + w * 0.5362;
        p[6] = w * 0.115926;
        return out * 0.11;
    };
    const low = () => { let y = 0; return (x, hz) => (y += (1 - Math.exp(-2 * Math.PI * hz / RATE)) * (x - y)); };
    const band = () => {   // 状态变量滤波器
        let l = 0, b = 0;
        return (x, hz, damp) => { const f = 2 * Math.sin(Math.PI * hz / RATE); l += f * b; b += f * (x - l - damp * b); return b; };
    };
    let walk = 0;
    const wander = low();
    const slow = hz => { if (random() < 0.0004) walk = white(); return wander(walk, hz); };   // 慢慢变的 -1..1
    let t = random() * 100, brown = 0, last = 0;
    const a = low(), b = band(), c = band();
    const drops = Array.from({ length: 5 }, () => ({ left: 0, hz: 0, phase: 0, loud: 0, span: 1 }));
    const drop = (chance, from, to, ms, loud) => {
        let sum = 0;
        for (const d of drops) {
            if (d.left <= 0) {
                if (random() < chance) { d.span = d.left = Math.round(RATE * ms / 1000 * (0.4 + random())); d.hz = from + random() * (to - from); d.phase = 0; d.loud = loud * (0.3 + random() * 0.7); }
                continue;
            }
            d.phase += 2 * Math.PI * d.hz / RATE;
            d.hz *= 1.00004;
            sum += Math.sin(d.phase) * d.loud * (d.left / d.span) ** 2;
            d.left--;
        }
        return sum;
    };
    const next = {
        pink: () => pink() * 1.5,
        brown: () => { brown = (brown + white() * 0.06) / 1.004; return a(brown, 900) * 1.1; },
        rain: () => { const x = pink(); const high = x - a(x, 700); return high * 1.6 + x * 0.35 + drop(0.0012, 1800, 5200, 9, 0.12); },
        sea: () => {
            t += 1 / RATE;
            const wave = (Math.sin(2 * Math.PI * t / 9.5) + 1) / 2 * 0.75 + (Math.sin(2 * Math.PI * t / 14.3 + 1) + 1) / 2 * 0.25;
            return a(pink(), 350 + 3800 * wave ** 3) * (0.35 + 2 * wave ** 2);
        },
        wind: () => { const s = slow(0.35); return b(pink(), 420 + 260 * s, 0.35) * (1 + 0.6 * s) * 0.55 + a(pink(), 260) * 0.6; },
        stream: () => { const s = slow(1.2); return c(white(), 1500 + 500 * s, 0.9) * 0.10 + pink() * 0.3 + drop(0.0022, 380, 1500, 45, 0.11); },
    }[kind];
    if (!next) throw failure(404, 'NOISE_UNKNOWN', '没有这种声音');
    // 小喇叭放不出很低的声音，去掉免得破音；开头一秒渐入
    let fade = 0, slowly = 0;
    return n => Float32Array.from({ length: n }, () => {
        const x = next();
        slowly = x - last + 0.965 * slowly;
        last = x;
        fade = Math.min(1, fade + 1 / RATE);
        return Math.tanh(slowly * fade);
    });
}
async function noise({ kind, signal, onPcm }) {
    const make = createNoise(kind);
    while (!signal?.aborted) {
        const samples = make(4096), pcm = Buffer.alloc(8192);
        for (let i = 0; i < 4096; i++) pcm.writeInt16LE(Math.round(samples[i] * 26000), i * 2);
        await onPcm(pcm);   // 设备收得慢就在这里等
        await new Promise(resolve => setImmediate(resolve));
    }
}

// ---------- 日历 ----------

const MONTHS = ['正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'];
const DAYS = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十', '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
const SOLAR = { '1-1': '元旦', '3-8': '妇女', '5-1': '劳动', '6-1': '儿童', '9-10': '教师', '10-1': '国庆', '12-25': '圣诞' };
const LUNAR = { '1-1': '春节', '1-15': '元宵', '5-5': '端午', '7-7': '七夕', '8-15': '中秋', '9-9': '重阳', '12-8': '腊八' };
// 每年一个数：低 4 位是闰几月，往上 12 位是各月大小（正月在最高位），第 17 位是闰月大小。
// 不用系统自带的农历：它把 2027 年春节算成 2 月 7 日（合朔在 2 月 6 日 23:56，差几分钟就错一天）。
const LUNAR_FROM = 1990, LUNAR_START = Date.UTC(1990, 0, 27);
const LUNAR_YEARS = [
    0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x05ac0, 0x0ab60, 0x096d5, 0x092e0,
    0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
    0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
    0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
    0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
    0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
];
/** 每个农历月的第一天（从 LUNAR_START 数第几天）、月份、是不是闰月。 */
const LUNAR_MONTHS = LUNAR_YEARS.flatMap(info => Array.from({ length: 12 }, (_, i) => [
    { month: i + 1, leap: false, days: info & (0x8000 >> i) ? 30 : 29 },
    ...((info & 15) === i + 1 ? [{ month: i + 1, leap: true, days: info & 0x10000 ? 30 : 29 }] : [])
]).flat());
let lunarDays = 0;
for (const item of LUNAR_MONTHS) { item.at = lunarDays; lunarDays += item.days; }
/** 公历某天的农历：{ month, day, leap } */
function lunar(year, month, day) {
    const n = Math.round((Date.UTC(year, month, day) - LUNAR_START) / 86400000);
    const found = LUNAR_MONTHS.findLast(item => item.at <= n) || LUNAR_MONTHS[0];
    return { month: found.month, day: Math.max(1, Math.min(found.days, n - found.at + 1)), leap: found.leap };
}
/** 清明：按寿星公式算。 */
const qingming = year => { const y = year % 100, c = year >= 2000 ? 4.81 : 5.59; return Math.floor(y * 0.2422 + c) - Math.floor(y / 4); };
function dayLabel(year, month, day) {
    const l = lunar(year, month, day), next = new Date(Date.UTC(year, month, day + 1)), after = lunar(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate());
    if (after.month === 1 && after.day === 1 && !after.leap) return ['除夕', 1];
    const feast = (!l.leap && LUNAR[`${l.month}-${l.day}`]) || SOLAR[`${month + 1}-${day}`] || (month === 3 && day === qingming(year) && '清明');
    if (feast) return [feast, 1];
    return [l.day === 1 ? MONTHS[l.month - 1] : DAYS[l.day - 1], 0];
}
function calendar({ month }, now = new Date()) {
    const offset = Math.max((LUNAR_FROM + 1 - now.getFullYear()) * 12, Math.min((LUNAR_FROM + LUNAR_YEARS.length - 1 - now.getFullYear()) * 12, Math.trunc(Number(month)) || 0));
    const first = new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, 1));
    const year = first.getUTCFullYear(), at = first.getUTCMonth(), days = new Date(Date.UTC(year, at + 1, 0)).getUTCDate();
    const today = lunar(now.getFullYear(), now.getMonth(), now.getDate());
    const note = offset ? '按 OK 回到今天' : `今天是农历${today.leap ? '闰' : ''}${MONTHS[today.month - 1]}${DAYS[today.day - 1]}`;
    const rows = Array.from({ length: days }, (_, i) => dayLabel(year, at, i + 1).join('\t'));
    return `${year} 年 ${at + 1} 月\t${(first.getUTCDay() + 6) % 7}\t${days}\t${offset ? 0 : now.getDate()}\t${note}\n${rows.join('\n')}\n`;
}
/** 今天是第几天，卡片用来判断是不是换了一天。 */
const today = (now = new Date()) => `${Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000)}\n`;

// ---------- 世界时钟 ----------

const ZONES = [['北京', 'Asia/Shanghai'], ['东京', 'Asia/Tokyo'], ['新加坡', 'Asia/Singapore'], ['迪拜', 'Asia/Dubai'], ['开罗', 'Africa/Cairo'], ['莫斯科', 'Europe/Moscow'], ['巴黎', 'Europe/Paris'], ['伦敦', 'Europe/London'],
    ['纽约', 'America/New_York'], ['芝加哥', 'America/Chicago'], ['洛杉矶', 'America/Los_Angeles'], ['悉尼', 'Australia/Sydney'], ['新德里', 'Asia/Kolkata']];
/** 某个时区现在比 UTC 早多少分钟。 */
function offsetOf(zone, now) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(now).map(part => [part.type, Number(part.value)]));
    return Math.round((Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - Math.floor(now / 60000) * 60000) / 60000);
}
function world(now = Date.now(), zone = localZone()) {
    const here = offsetOf(zone, now);
    const rows = ZONES.map(([name, item]) => [name, offsetOf(item, now) - here, item === zone]);
    return [...rows.filter(row => row[2]), ...rows.filter(row => !row[2])].map(([name, minutes]) => `${name}\t${minutes}\n`).join('');
}

// ---------- 单词和古诗 ----------

/** 念出来的是 16 kHz，小应用一律按 24 kHz 放：每两个采样变三个（三次插值）。块可以任意切。 */
function createUpsampler() {
    let odd = Buffer.alloc(0), kept = [0, 0, 0], phase = 0;   // kept：前面的三个采样；phase：下一个输出点在它们后面多少个三分之一采样
    return data => {
        const all = odd.length ? Buffer.concat([odd, data]) : data, count = all.length >> 1;
        odd = Buffer.from(all.subarray(count * 2));
        const out = Buffer.alloc((Math.ceil(count * 3 / 2) + 1) * 2);
        let n = 0;
        for (let i = 0; i < count; i++) {
            const [a, b, c] = kept, d = all.readInt16LE(i * 2);
            for (; phase < 3; phase += 2) {   // b 和 c 之间
                const t = phase / 3;
                const y = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
                out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(y))), n++ * 2);
            }
            phase -= 3;
            kept = [b, c, d];
        }
        return out.subarray(0, n * 2);
    };
}

const GROUP = 10;
const words = ({ from }) => {
    const at = wrap(from, WORDS.length);
    return Array.from({ length: GROUP }, (_, i) => WORDS[(at + i) % WORDS.length].join('\t') + '\n').join('');
};
/** 念单词再念例句。 */
const wordSpeech = at => { const [word, , example] = WORDS[wrap(at, WORDS.length)]; return `${word}.\n${example}`; };
const poemAt = at => { const index = wrap(at, POEMS.length); return { index, ...POEMS[index] }; };
const poem = ({ at }) => { const { index, title, author, lines } = poemAt(at); return `${title}\t${author}\t${index}\n${lines.join('\n')}\n`; };
const poemSpeech = at => { const { title, author, lines } = poemAt(at); return `${title}。${author.replace('·', '，')}。\n${lines.join('\n')}`; };

const DATA = { weather, radio: radioList, tv: () => require('./device-tv').list(), calendar, world: () => world(), words, poem, water: () => today() };
/** 某个应用要的文字；不认识的返回 null。 */
const read = async (id, query) => Object.hasOwn(DATA, id) ? DATA[id](query) : null;

module.exports = { read, weather, cities, sky, radio, radioList, radioChannels, station, noise, createNoise, NOISES, calendar, lunar, dayLabel, world, words, wordSpeech, poem, poemSpeech, today, createUpsampler, WORDS, POEMS, RATE };
