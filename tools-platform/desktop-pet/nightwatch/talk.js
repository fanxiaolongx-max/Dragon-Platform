// 小伙伴的对话：[发言者序号, 中文, English]，序号超出人数时轮回。
(function (host) {
    'use strict';
    const api = {
        chat: [
            [[0, '主人多久没动了？', 'How long since they moved?'], [1, '五分钟', 'Five minutes'], [2, '那叫下班', 'That is called leaving'], [0, '不，那叫加班睡着了', 'No, asleep on overtime']],
            [[0, '我修好了一个 bug', 'I fixed a bug'], [1, '然后呢', 'And then?'], [0, '它的家属来了', 'Its family showed up']],
            [[0, '这需求很简单', 'This task is easy'], [1, '上一个这么说的人', 'The last one who said that'], [2, '工位已经换人了', 'has a new desk owner now']],
            [[0, '你怎么越来越淡', 'You look faded'], [1, '绩效被优化了', 'My review was optimized'], [0, '那是透明度', 'That is just opacity']],
            [[0, '人生的意义是什么', 'What is the meaning of life?'], [1, '404', '404'], [2, '刷新试试', 'Try refreshing'], [1, '还是 404', 'Still 404']],
            [[0, '在我机器上是好的', 'Works on my machine'], [1, '那把你也部署上去', 'Then we deploy you too']],
            [[0, '老板说我们是一家人', 'Boss says we are family'], [1, '难怪不发工资', 'No wonder we are unpaid']],
            [[0, '我做了备份', 'I made a backup'], [1, '试过恢复吗', 'Ever tried restoring it?'], [0, '……气氛突然安静', '... suddenly quiet']],
            [[0, 'AI 会取代我们吗', 'Will AI replace us?'], [1, '它看了一眼代码', 'It took one look at the code'], [2, '主动辞职了', 'and resigned']],
            [[0, '注释写着：别动', 'The comment says: do not touch'], [1, '谁写的', 'Who wrote it?'], [0, '一个动过的人', 'Someone who touched it']]
        ],
        fire: [
            [[0, '讲个恐怖故事', 'Tell us a scary story'], [1, '周五，下午五点', 'Friday, five p.m.'], [2, '有人点了发布', 'someone hit deploy'], [0, '然后关了手机', 'then turned off their phone']],
            [[0, '柴火不够了', 'We are low on firewood'], [1, '烧需求文档', 'Burn the specs'], [2, '反正没人看', 'Nobody reads them anyway']],
            [[0, '这火真旺', 'What a fire'], [1, '那是生产环境', 'That is production'], [0, '……挺暖和的', '... cozy, though']],
            [[0, '烤的什么，真香', 'Smells good, what is it?'], [1, '主人的显卡', 'Their graphics card']],
            [[0, '许个愿吧', 'Make a wish'], [1, '希望永不宕机', 'Never go down'], [2, '许小一点', 'Something smaller'], [1, '希望宕机时不值班', 'Not on call when it does']],
            [[0, '流星！', 'A shooting star!'], [1, '是坏点', 'A dead pixel'], [0, '那也许个愿', 'I will wish on it anyway']],
            [[0, '前任维护者呢', 'Where is the last maintainer?'], [1, '在火里', 'In the fire'], [2, '他说的是文档', 'He means the docs']],
            [[0, '我们会死吗', 'Do we ever die?'], [1, '主人动鼠标就会', 'When the mouse moves'], [2, '每天死好几次', 'Several times a day'], [0, '习惯就好', 'You get used to it']]
        ],
        tea: [
            [[0, '这茶什么年份', 'What year is this tea?'], [1, '1970 年 1 月 1 日', 'January 1st, 1970'], [0, '好茶，纪元陈酿', 'Ah, an epoch vintage']],
            [[0, '水怎么这么快开', 'How did it boil so fast?'], [1, '壶放在 CPU 上', 'The pot is on the CPU']],
            [[0, '喝茶使人平静', 'Tea keeps you calm'], [1, '线上报警了', 'Production is paging us'], [0, '再来一壶', 'Another pot, then']],
            [[0, '慢慢喝，不赶', 'Sip slowly, no rush'], [1, '排期呢', 'And the deadline?'], [0, '泡在壶里了', 'Steeping in the pot']],
            [[0, '敬上一个版本', 'To the previous version'], [1, '它走得很突然', 'It went so suddenly'], [2, '是我回滚的', 'I rolled it back']],
            [[0, '杯子怎么是空的', 'Why is my cup empty?'], [1, '半空还是全空', 'Half empty or fully?'], [2, '是 undefined', 'It is undefined']],
            [[0, '养生要趁早', 'Start wellness early'], [1, '你昨天几点睡', 'When did you sleep?'], [0, '今天', 'Today']],
            [[0, '聊点开心的', 'Say something cheerful'], [1, '明天周一', 'Tomorrow is Monday'], [2, '把他拉黑', 'Block him']]
        ],
        ball: [
            [[0, '接锅！', 'Catch the blame!'], [1, '这不是球吗', 'Is this not a ball?'], [0, '接了就是锅', 'Not once you catch it']],
            [[0, '传给你了', 'Passing it to you'], [1, '我转给别的部门', 'Forwarding it to another team'], [0, '专业', 'Professional']],
            [[0, '手别抖', 'Steady hands'], [1, '咖啡喝多了', 'Too much coffee'], [0, '那叫高可用', 'That is high availability']]
        ]
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else host.NightwatchTalk = api;
})(typeof window !== 'undefined' ? window : null);
