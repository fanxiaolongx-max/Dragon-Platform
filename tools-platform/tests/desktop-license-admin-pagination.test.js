const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'backend/views/desktop-license-admin.html'), 'utf8');
const route = fs.readFileSync(path.join(root, 'backend/routes/desktop-license-admin.js'), 'utf8');

test('Desktop License admin hides archived records by default and fetches them on demand', () => {
    assert.match(html, /id="showArchived" type="checkbox">/);
    assert.doesNotMatch(html, /id="showArchived"[^>]*checked/);
    assert.match(html, /includeArchived=\$\{\$\('showArchived'\)\.checked\?'1':'0'\}/);
    assert.match(html, /\$\('showArchived'\)\.onchange=\(\)=>load\(true\)/);
    assert.match(route, /req\.query\.includeArchived === '1'/);
});

test('Desktop License admin paginates and visually de-emphasizes archived cards', () => {
    assert.match(html, /id="pageSize"/);
    assert.match(html, /id="prevPage"/);
    assert.match(html, /id="nextPage"/);
    assert.match(html, /filtered\.slice\(start,start\+pageSize\)/);
    assert.match(html, /\.card\.is-archived\{opacity:\.5/);
    assert.match(html, /classList\.toggle\('is-archived'/);
});

test('Desktop License admin inline script remains valid JavaScript', () => {
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(script, 'inline script should exist');
    assert.doesNotThrow(() => new Function(script));
});

test('license highlights follow effective validity, seven-day boundary, revocation and machine binding', () => {
    const elements=new Map();
    const element=id=>{
        if(!elements.has(id))elements.set(id,{value:id==='pageSize'?'10':'',checked:false,
            classList:{toggle(){},contains(){return false;}},querySelectorAll(){return [];},addEventListener(){}});
        return elements.get(id);
    };
    const context={document:{title:'Desktop License',getElementById:element,querySelectorAll:()=>[],querySelector:()=>null,addEventListener(){}},
        localStorage:{getItem:()=>''},fetch:async()=>({ok:true,json:async()=>({licenses:[],requests:[]})}),setInterval(){},setTimeout(){},clearTimeout(){}};
    vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],context);
    const now=Date.UTC(2026,9,18),day=86400000;
    const row={status:'active',machine:{machineId:'a'.repeat(32)},notBefore:now-day,expiresAt:now+8*day};
    const state=(patch={})=>context.licensePresentation({...row,...patch},now);
    assert.equal(state().status,'active');
    assert.equal(state({expiresAt:now+7*day+1}).status,'active');
    assert.equal(state({expiresAt:now+7*day}).status,'expiring');
    assert.equal(state({expiresAt:now+7*day}).remaining,'剩余 7 天');
    assert.equal(state({expiresAt:now+30*60000}).remaining,'不足 1 小时');
    assert.equal(state({expiresAt:now}).status,'expired');
    assert.equal(state({status:'revoked',expiresAt:now+day}).status,'revoked');
    assert.equal(state({status:'archived'}).status,'archived');
    assert.equal(state({machine:null}).status,'unbound');
    assert.equal(state({notBefore:now+day}).status,'scheduled');
    for(const expiresAt of [undefined,null,'bad',0])assert.equal(state({expiresAt}).status,'unknown');
    assert.equal(state({status:'revoked'}).remaining,'');
    assert.equal(state({status:'archived'}).remaining,'');
});

test('Users & Devices panorama renders compact status-colored cards accurately', () => {
    const elements=new Map();
    const element=id=>{
        if(!elements.has(id))elements.set(id,{id,value:id==='pageSize'?'10':'',checked:false,innerHTML:'',textContent:'',style:{},dataset:{},
            classList:{toggle(){},contains(){return false;}},querySelectorAll(){return [];},addEventListener(){}});
        return elements.get(id);
    };
    const now=Date.UTC(2026,9,18),day=86400000;
    const sample=[
        {licenseId:'l1',label:'Alice',status:'active',issuedAt:new Date(now-30*day).toISOString(),expiresAt:now+20*day,machine:{machineId:'m1'.repeat(16),host:'PC-ALICE',platform:'win32',arch:'x64'}},
        {licenseId:'l2',label:'Bob',status:'active',issuedAt:new Date(now-30*day).toISOString(),expiresAt:now+3*day,machine:{machineId:'m2'.repeat(16),host:'MAC-BOB',platform:'darwin',arch:'arm64',source:'fallback'}},
        {licenseId:'l3',label:'Charlie',status:'active',issuedAt:new Date(now-60*day).toISOString(),expiresAt:now-2*day,machine:{machineId:'m3'.repeat(16),host:'PC-CHARLIE',platform:'linux',arch:'x64'}},
        {licenseId:'l4',label:'Dave',status:'revoked',issuedAt:new Date(now-10*day).toISOString(),expiresAt:now+15*day,machine:{machineId:'m4'.repeat(16),host:'PC-DAVE',platform:'win32',arch:'x64'}}
    ];
    const origNow=Date.now;
    Date.now=()=>now;
    try{
        const context={document:{title:'Desktop License',getElementById:element,querySelectorAll:()=>[],querySelector:()=>null,addEventListener(){}},
            localStorage:{getItem:()=>''},fetch:async()=>({ok:true,json:async()=>({licenses:sample,requests:[]})}),setInterval(){},setTimeout(){},clearTimeout(){},Date};
        vm.runInNewContext(`${html.match(/<script>([\s\S]*?)<\/script>/)[1]}\nthis.__setRecords = r => { records = r; };`,context);
        context.__setRecords(sample);
        context.renderUsersAndDevicesView();
        const usersHtml=element('usersContainer').innerHTML;
        const devicesHtml=element('devicesContainer').innerHTML;
        assert.match(usersHtml,/<article class="user-card is-active">[\s\S]*Alice[\s\S]*<span class="badge active">有效 · 20天<\/span>/);
        assert.match(usersHtml,/<article class="user-card is-expiring">[\s\S]*Bob[\s\S]*<span class="badge expiring">临期 · 3天<\/span>/);
        assert.match(usersHtml,/<article class="user-card is-expired">[\s\S]*Charlie[\s\S]*<span class="badge expired">已过期<\/span>/);
        assert.match(usersHtml,/<article class="user-card is-revoked">[\s\S]*Dave[\s\S]*<span class="badge revoked">已撤销<\/span>/);
        assert.match(devicesHtml,/<article class="user-card is-expiring">[\s\S]*MAC-BOB[\s\S]*弱标识/);
        assert.match(devicesHtml,/data-jump-search="/);
    }finally{
        Date.now=origNow;
    }
});
