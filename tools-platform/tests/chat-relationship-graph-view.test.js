const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const graphSource = fs.readFileSync(path.join(
    __dirname,
    '..',
    'frontend',
    'js',
    'shared',
    'ai-knowledge-graph-spatial-themes-v5.js'
), 'utf8');

test('chat relationship overview expands every group and discussion by default', () => {
    assert.match(graphSource, /state\.chatView = \{ mode:'overview', nodeId:null \}/);
    assert.match(graphSource, /\['group', 'discussion'\]\.includes\(node\.conversationType\)/);
    assert.match(graphSource, /expandedConversationIds\.has\(edge\.source\)/);
    assert.doesNotMatch(graphSource, /defaultExpandedConversation/);
});

test('chat relationship overview creates a separate person node for each conversation', () => {
    assert.match(graphSource, /instanceId = `\$\{person\.id\}:conversation:/);
    assert.match(graphSource, /canonicalPersonId: person\.id/);
    assert.match(graphSource, /scopeConversationId: conversation\?\.conversationId/);
    assert.match(graphSource, /instanceEdges\.push\(\{ \.\.\.edge, target: instanceId \}\)/);
    assert.match(graphSource, /node\.canonicalPersonId \|\| node\.id/);
});

test('chat relationship overview limits high-volume recent conversations with an adjustable slider', () => {
    assert.match(graphSource, /chatConversationLimit:40/);
    assert.match(graphSource, /id="aiKgChatLimit" type="range"/);
    assert.match(graphSource, /Number\(right\.messageCount\).*Number\(left\.messageCount\)/);
    assert.match(graphSource, /right\.lastMessageTime.*localeCompare/);
    assert.match(graphSource, /rankedConversations\.slice\(0, chatConversationLimit/);
    assert.match(graphSource, /scheduleChatLimitRender/);
});

test('chat relationship graph caps per-group overview members, guards physics, and skips dense edge shadows', () => {
    assert.match(graphSource, /perGroupMemberCap =/);
    assert.match(graphSource, /type: 'chatMoreMembers'/);
    assert.match(graphSource, /distanceSq = Math\.max\(24, rawDistanceSq\)/);
    assert.match(graphSource, /maxWorldExtent/);
    assert.match(graphSource, /denseScene = state\.edges\.length > 220/);
    assert.match(graphSource, /const screenMap = new Map\(\)/);
});
