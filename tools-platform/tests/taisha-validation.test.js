const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createTaishaDomHarness() {
  const htmlPath = path.join(__dirname, '..', 'backend', 'builtin-tools', 'taisha', 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const scriptMatches = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptMatches.length >= 2, 'taisha/index.html should contain inline scripts');
  const mainScript = scriptMatches[scriptMatches.length - 1][1];
  assert.doesNotThrow(() => new vm.Script(mainScript), 'main inline script must parse cleanly');

  const elemMap = new Map();
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...cls) => cls.forEach(c => set.add(c)),
      remove: (...cls) => cls.forEach(c => set.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (set.has(c)) { set.delete(c); return false; }
          set.add(c); return true;
        }
        if (force) set.add(c); else set.delete(c);
        return Boolean(force);
      },
      contains: c => set.has(c),
      _set: set
    };
  };
  const makeElem = (id, init = {}) => {
    const node = {
      id,
      value: init.value ?? '',
      checked: init.checked ?? false,
      disabled: false,
      innerHTML: '',
      textContent: '',
      title: '',
      options: [],
      style: {},
      dataset: {},
      classList: makeClassList(),
      _listeners: {},
      addEventListener: (ev, fn) => {
        if (!node._listeners[ev]) node._listeners[ev] = [];
        node._listeners[ev].push(fn);
      },
      contains: () => false,
      querySelector: () => null,
      querySelectorAll: () => [],
      setAttribute: () => {},
      getAttribute: () => '',
      appendChild: () => {},
      removeChild: () => {},
      insertAdjacentHTML: () => {},
      scrollTop: 0,
      scrollHeight: 0,
      focus: () => {},
      select: () => {},
      setSelectionRange: () => {}
    };
    elemMap.set(id, node);
    return node;
  };

  // Pre-seed inputs referenced during boot and validation
  const defaults = {
    cfgTopoMode: { value: 'stack' },
    cfgSwIp: { value: '192.168.56.254' },
    cfgSwUser: { value: 'admin' },
    cfgSwPass: { value: 'Admin@123' },
    cfgSw2Ip: { value: '192.168.56.253' },
    cfgSw2User: { value: 'admin' },
    cfgSw2Pass: { value: 'Admin@123' },
    cfgVlan: { value: '10' },
    cfgPingTries: { value: '15' },
    cfgSaveSw: { value: '1' },
    cfgVerifyNewIbmc: { value: '1' },
    cfgFactoryIbmcIp: { value: '192.168.2.100' },
    cfgIbmcMask: { value: '255.255.255.0' },
    cfgIbmcGw: { value: '8.35.155.1' },
    cfgOsNetMode: { value: 'lacp' },
    cfgOsPrefix: { value: '19' },
    cfgGw: { value: '60.11.40.1' },
    cfgPingIp: { value: '62.2.90.164' },
    cfgBondName: { value: 'bond0' },
    cfgConcurrency: { value: '10' },
    cfgSolAutoUnlock: { value: '1' },
    cfgMobaPassPolicy: { value: 'never' },
    cfgStrictLacp: { value: '0' },
    cfgVerboseSteps: { value: '1' },
    cfgDebugEcho: { value: '0' },
    cfgIbmcUser: { value: 'Administrator' },
    cfgIbmcPass: { value: 'Admin@9000' },
    cfgOsUser: { value: 'root' },
    cfgOsPass: { value: 'O&m15213' },
    cfgSpeed: { value: '50' },
    cfgSolPause: { value: '800' },
    selScriptVer: { value: 'v20' },
    selCase: { value: 'case1' },
    selSpeed: { value: '3' },
    chkStepSw: { checked: true },
    chkStepIbmcIp: { checked: true },
    chkStepOsBond: { checked: true },
    chkStepSshSelinux: { checked: true },
    chkStepVerify: { checked: true },
    wizMapInput: { value: '' },
    wizTopoPc1: { value: '' },
    wizTopoPc2: { value: '192.168.2.200/24' },
    wizValBadge: {},
    wizValidationBanner: {},
    validationGateModal: {},
    vgModalTitle: {},
    vgModalBody: {},
    vgModalConfirmBtn: {},
    modalInput: {},
    scriptEditor: { value: '' },
    scriptMetaLabel: {},
    toastBox: {}
  };
  for (const [id, init] of Object.entries(defaults)) makeElem(id, init);

  const storage = new Map();
  const sandbox = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    JSON,
    Error,
    URLSearchParams,
    Blob: class FakeBlob { constructor(parts, opts) { this.parts = parts; this.type = opts?.type || ''; } },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    navigator: { platform: 'Linux', clipboard: { writeText: async () => {} } },
    location: { hostname: 'localhost', pathname: '/custom-tools/taisha/', search: '' },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    },
    document: {
      body: { dataset: {}, classList: makeClassList(), setAttribute: () => {}, appendChild: () => {}, removeChild: () => {} },
      head: { appendChild: () => {} },
      documentElement: { setAttribute: () => {} },
      activeElement: null,
      getElementById: id => {
        if (!elemMap.has(id)) makeElem(id, {});
        return elemMap.get(id);
      },
      querySelectorAll: () => [],
      createElement: tag => makeElem(`anon-${tag}-${elemMap.size}`),
      addEventListener: () => {},
      execCommand: () => true
    },
    addEventListener: () => {},
    self: {},
    top: {}
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.top = sandbox;
  vm.runInNewContext(mainScript, sandbox, { filename: 'taisha-main.js' });
  return { sandbox, elemMap };
}

test('taisha strict IPv4, contiguous mask, port normalization, and Linux interface checks', () => {
  const { sandbox } = createTaishaDomHarness();
  const dbg = sandbox.__taishaDebug;

  // Host IPv4 rejects 0.x, 127.x, multicast >=224, broadcast, leading zeros, empty octets
  assert.equal(dbg.isValidHostIpv4('8.35.155.29'), true);
  assert.equal(dbg.isValidHostIpv4('192.168.56.254'), true);
  assert.equal(dbg.isValidHostIpv4('0.1.2.3'), false);
  assert.equal(dbg.isValidHostIpv4('127.0.0.1'), false);
  assert.equal(dbg.isValidHostIpv4('224.0.0.1'), false);
  assert.equal(dbg.isValidHostIpv4('240.0.0.1'), false);
  assert.equal(dbg.isValidHostIpv4('255.255.255.255'), false);
  assert.equal(dbg.isValidHostIpv4('192.168..1'), false);
  assert.equal(dbg.isValidHostIpv4('192.168.010.1'), false);
  assert.equal(dbg.isValidHostIpv4('1e2.1.1.1'), false);

  // Contiguous netmask validation & RFC 3021 /31 handling
  assert.equal(dbg.parseMaskToPrefix('255.255.255.0'), 24);
  assert.equal(dbg.parseMaskToPrefix('24'), 24);
  assert.equal(dbg.parseMaskToPrefix('/19'), 19);
  assert.equal(dbg.parseMaskToPrefix('255.0.255.0'), null);
  assert.equal(dbg.parseMaskToPrefix('255.255.255.254'), 31);
  assert.equal(dbg.isNetOrBcastInt(dbg.ipToInt('8.35.155.0'), 24), true);
  assert.equal(dbg.isNetOrBcastInt(dbg.ipToInt('8.35.155.255'), 24), true);
  assert.equal(dbg.isNetOrBcastInt(dbg.ipToInt('8.35.155.1'), 24), false);
  assert.equal(dbg.isNetOrBcastInt(dbg.ipToInt('10.0.0.0'), 31), false);

  // Port normalization catches equivalent switch interface names
  assert.equal(dbg.normalizePortKey('GE 0/0/2'), 'ge0/0/2');
  assert.equal(dbg.normalizePortKey('GigabitEthernet0/0/2'), 'ge0/0/2');
  assert.equal(dbg.normalizePortKey('XGigabitEthernet0/0/1'), '10ge0/0/1');
  assert.equal(dbg.normalizePortKey('XGE0/0/1'), '10ge0/0/1');

  // Linux NIC / Bond name validation blocks dangerous/reserved names
  assert.equal(dbg.isValidLinuxIfaceName('bond0'), true);
  assert.equal(dbg.isValidLinuxIfaceName('.'), false);
  assert.equal(dbg.isValidLinuxIfaceName('..'), false);
  assert.equal(dbg.isValidLinuxIfaceName('-bond0'), false);
  assert.equal(dbg.isValidLinuxIfaceName('lo'), false);
  assert.equal(dbg.isValidLinuxIfaceName('all'), false);
  assert.equal(dbg.isValidLinuxIfaceName('net-static'), false);
});

test('taisha validation passes defaults cleanly, catches typos/collisions/unparsed edits, and blocks export + DragonClaw', async () => {
  const { sandbox, elemMap } = createTaishaDomHarness();

  // Default seeded config & hosts should pass with 0 errors and 0 warnings
  const cleanRes = sandbox.runTaishaValidation();
  assert.equal(cleanRes.errors.length, 0);
  assert.equal(cleanRes.warnings.length, 0);

  // Case 1: parseExcelPaste keeps invalid IP row instead of silently dropping it, and flags cell error
  const parseRes = sandbox.parseExcelPaste([
    'Switch\tSwitch_Port\tNew_iBMC_IP\tOS_IP\tNote',
    'SW1\tGE0/0/2\t8.35.155.999\t60.11.42.99\tNode-01',
    'SW1\tGigabitEthernet0/0/2\t8.35.155.255\t60.11.63.255\tNode-02'
  ].join('\n'), 'replace', '极简向导映射表');
  assert.equal(parseRes.ok, true);
  assert.equal(parseRes.total, 2, 'invalid IP row must not be silently dropped');
  assert.ok(parseRes.badRowCount >= 1);

  const errRes = sandbox.runTaishaValidation();
  assert.ok(errRes.stage1Errors.some(m => m.includes('8.35.155.999')), 'should catch invalid iBMC IP typo');
  assert.ok(errRes.stage1Errors.some(m => m.includes('同交换机端口重复')), 'should catch GE0/0/2 == GigabitEthernet0/0/2 duplicate');
  assert.ok(errRes.stage1Errors.some(m => m.includes('网络地址或广播地址')), 'should catch 8.35.155.255/24 broadcast');
  assert.ok(errRes.stage2Errors.some(m => m.includes('网络地址或广播地址')), 'should catch 60.11.63.255/19 OS broadcast');

  // Gate blocks export via in-app modal (never proceeds)
  let proceeded = false;
  assert.equal(sandbox.gateTaishaAction('stage1', () => { proceeded = true; }), false);
  assert.equal(proceeded, false);
  assert.equal(elemMap.get('validationGateModal').classList.contains('open'), true);

  // DragonClaw workbench refuses to launch on invalid Stage 1/2 config
  await assert.rejects(
    () => sandbox.TaiShaWorkbench.run('stage1'),
    err => /8\.35\.155\.999|重复|广播地址|非法/.test(err.message)
  );

  // Case 2: Valid rows + unparsed #wizMapInput edit blocks export until parsed
  sandbox.parseExcelPaste([
    'Switch\tSwitch_Port\tNew_iBMC_IP\tOS_IP\tNote',
    'SW1\tGE0/0/2\t8.35.155.29\t60.11.42.99\tNode-01',
    'SW2\tGE0/0/3\t8.35.155.30\t60.11.42.100\tNode-02'
  ].join('\n'), 'replace', '极简向导映射表');
  assert.equal(sandbox.runTaishaValidation().errors.length, 0);

  elemMap.get('wizMapInput').value = 'Switch\tSwitch_Port\tNew_iBMC_IP\tOS_IP\tNote\nSW1\tGE0/0/2\t8.35.155.29\t60.11.42.99\tEdited';
  sandbox.onWizardMapInputChange();
  const dirtyRes = sandbox.runTaishaValidation();
  assert.ok(dirtyRes.errors.some(m => m.includes('尚未解析')), 'dirty textarea should block export');

  // Parsing clears dirty flag and allows export
  sandbox.parseWizardMinimalMap();
  assert.equal(sandbox.runTaishaValidation().errors.length, 0);
  sandbox.gateTaishaAction('both', () => { proceeded = true; });
  assert.equal(proceeded, true);

  // Case 3: OS /31 mask emits warning (confirmable), NOT hard error
  elemMap.get('cfgOsPrefix').value = '31';
  const res31 = sandbox.runTaishaValidation();
  assert.ok(res31.stage2Warnings.some(m => m.includes('/31')));
  assert.equal(res31.stage2Errors.some(m => m.includes('掩码位非法')), false);

  // Case 4: Host CRUD modal validation rejects duplicate port / cross-subnet GW
  elemMap.get('cfgOsPrefix').value = '19';
  sandbox.openHostModal('');
  elemMap.get('ehHostname').value = 'Node-03';
  elemMap.get('ehSwTag').value = 'SW1';
  elemMap.get('ehMgmtPort').value = 'GigabitEthernet0/0/2';
  elemMap.get('ehIbmcIp').value = '8.35.155.31';
  elemMap.get('ehIbmcNet').value = '255.255.255.0 / 8.35.155.1';
  elemMap.get('ehOsIp').value = '60.11.42.101';
  elemMap.get('ehPrefix').value = '19';
  elemMap.get('ehOsGw').value = '60.11.40.1';
  elemMap.get('ehPingPcIp').value = '62.2.90.164';
  elemMap.get('ehEnabled').value = 'true';
  const beforeCount = sandbox.__taishaDebug.getHostInventory().length;
  sandbox.saveHostModal();
  assert.equal(sandbox.__taishaDebug.getHostInventory().length, beforeCount, 'duplicate normalized port must be rejected');

  // Row-level iBMC gateway network/broadcast check
  sandbox.parseExcelPaste([
    'Switch\tSwitch_Port\tNew_iBMC_IP\tNetmask\tGateway\tNote',
    'SW1\tGE0/0/2\t8.35.155.29\t255.255.255.0\t8.35.155.255\tNode-01'
  ].join('\n'), 'replace', '极简向导映射表');
  const gwErrRes = sandbox.runTaishaValidation();
  assert.ok(gwErrRes.stage1Errors.some(m => m.includes('网络地址或广播地址')), 'row-level iBMC GW broadcast must be flagged');
});
