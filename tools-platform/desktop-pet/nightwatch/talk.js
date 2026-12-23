// 小伙伴的对话：[发言者序号, 中文, English]，序号超出人数时轮回。
(function (host) {
    'use strict';
    const api = {
        chat: [
            [[0, '主人多久没动鼠标了？', 'How long since the mouse moved?'], [1, '久到我都缓存过期了', 'Long enough for my cache to expire'], [0, '那我们再玩会儿', 'Then let us keep playing']],
            [[0, '你说像素会累吗', 'Do pixels get tired?'], [1, '会，所以我们要一直换位置', 'Yes, that is why we keep moving'], [0, '原来散步是工作', 'So strolling is our job']],
            [[0, '我昨天修好了一个 bug', 'I fixed a bug yesterday'], [1, '然后呢？', 'And then?'], [0, '它带着家人来了', 'It came back with its family']],
            [[0, '这个需求很简单', 'This task is easy'], [1, '……', '...'], [2, '……', '...'], [0, '我自己都不信', 'I do not believe me either']],
            [[0, '隔壁屏幕好玩吗', 'Is the next screen fun?'], [1, '听说那边分辨率更高', 'I hear it has more resolution'], [0, '但我们这边房租低', 'But rent is lower here']],
            [[0, '你用 Tab 还是空格', 'Tabs or spaces?'], [1, '我用爱', 'I use love'], [0, '编译不过的', 'That will not compile']],
            [[0, '嘘，主人好像回来了', 'Shh, I think they are back'], [1, '是桌子晃了一下', 'The desk just wobbled'], [0, '吓得我掉了两个像素', 'I dropped two pixels']]
        ],
        fire: [
            [[0, '讲个恐怖故事吧', 'Tell us a scary story'], [1, '周五下午五点……', 'Friday, five p.m. ...'], [2, '有人点了发布', 'someone hit deploy'], [0, '别说了别说了', 'Stop, stop, stop']],
            [[0, '柴火还够吗', 'Enough firewood?'], [1, '把旧日志都烧了吧', 'Burn the old logs'], [0, '难怪这么旺', 'No wonder it is so bright']],
            [[0, '好暖和', 'So warm'], [1, '这是软件渲染的火', 'This fire is rendered in software'], [0, '那也暖和', 'Still warm']],
            [[0, '你有什么愿望', 'Any wishes?'], [1, '想当一颗高刷像素', 'To be a high refresh pixel'], [2, '我想要一个圆角', 'I want one rounded corner'], [0, '都会实现的', 'It will all come true']],
            [[0, '烤棉花糖吗', 'Marshmallow?'], [1, '你那是一个白色像素', 'That is a white pixel'], [0, '烤一下就是焦糖色了', 'Toast it and it turns caramel']],
            [[0, '今晚星星好多', 'So many stars tonight'], [1, '那是坏点吧', 'Those are dead pixels'], [0, '嘘，浪漫一点', 'Shh, be romantic']]
        ],
        tea: [
            [[0, '水开了', 'The water is boiling'], [1, '再等等，火候没到', 'Wait, not quite ready'], [0, '你这是 busy waiting', 'That is busy waiting']],
            [[0, '这茶什么年份', 'What year is this tea?'], [1, '1970 年 1 月 1 日', 'January 1st, 1970'], [0, '好茶，纪元陈酿', 'Ah, an epoch vintage']],
            [[0, '慢慢喝，不赶进度', 'Sip slowly, no rush'], [1, '排期呢？', 'And the deadline?'], [0, '也泡进去了', 'Steeping with the leaves']],
            [[0, '来，添一杯', 'Here, a refill'], [1, '杯子溢出了', 'The cup overflowed'], [2, 'try { drink() }', 'try { drink() }'], [0, '拿抹布来', 'Fetch a cloth']],
            [[0, '喝茶使人平静', 'Tea keeps you calm'], [1, '刚才线上报警了', 'Production just paged us'], [0, '……再来一壶', '... another pot']]
        ],
        ball: [
            [[0, '接住！', 'Catch!'], [1, 'ACK', 'ACK'], [0, '再来一个包', 'Here is another packet'], [1, '没丢包', 'No packet loss']],
            [[0, '看我的抛物线', 'Watch my parabola'], [1, 'y = -x² + 帅', 'y = -x² + style'], [0, '接稳啦', 'Hold it steady']],
            [[1, '传这边！', 'Over here!'], [0, '异步传球，请等待', 'Async pass, please await'], [1, '已 resolve', 'Resolved']]
        ]
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else host.NightwatchTalk = api;
})(typeof window !== 'undefined' ? window : null);
