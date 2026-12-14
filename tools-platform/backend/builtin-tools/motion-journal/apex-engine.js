/* =========================================================
   BILINGUAL ENGINE (ZH / EN) & DYNAMIC CLIMBING GRADE ENGINE (v5.6)
   ========================================================= */
const WEEKDAY_NAMES_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/* =========================================================
   STANDALONE SINGLE-FILE OFFLINE OS ENGINE (v7.0)
   ========================================================= */
function isStandalone() {
  return !!(window.__APEX_STANDALONE__ && window.__APEX_STANDALONE__.enabled);
}

function mediaSrc(filename) {
  if (!filename) return "";
  if (isStandalone()) {
    const map = window.__APEX_STANDALONE__.media || {};
    if (map[filename]) return map[filename];
    if (!filename.startsWith("motion_")) return "";
    return APP.exercises.find(ex=>ex.media_file===filename && /^data:image\/(?:gif|webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(ex.motion_media || ""))?.motion_media || "";
  }
  return "/media/" + encodeURIComponent(filename);
}

const StandaloneStore = {
  KEYS: {
    exportId: "apex_sa_export_id_v7",
    profile: "apex_sa_profile_v7",
    mesocycle: "apex_sa_mesocycle_v7",
    logs: "apex_sa_logs_v7",
    customEx: "apex_sa_custom_ex_v7",
    deletedEx: "apex_sa_deleted_ex_v7",
    auto: "apex_sa_auto_v7"
  },
  read(k, fallback) {
    try {
      const raw = studioStorage.getItem(this.KEYS[k]);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  },
  write(k, val) {
    try { studioStorage.setItem(this.KEYS[k], JSON.stringify(val)); } catch (e) {
      console.warn("[StandaloneStore] localStorage quota warning:", e);
    }
  },
  clearAllEdits() {
    Object.values(this.KEYS).forEach(k => studioStorage.removeItem(k));
    studioStorage.removeItem("apex_checked_v4");
    studioStorage.removeItem("apex_telem_v4");
    studioStorage.removeItem("apex_mesocycle_v4");
  },
  rehydrateExercises(list) {
    if (!Array.isArray(list)) return [];
    const DEF_PIT = ["保持核心收紧与脊柱中立，避免借惯性代偿", "如为攀岩期大重量拉类动作，注意保护手指握力"];
    const DEF_PIT_EN = ["Keep core braced and spine neutral; avoid momentum compensation", "Monitor finger and grip fatigue on heavy pulls during climbing blocks"];
    return list.map(raw => {
      if (!raw || raw.tier === "core") return raw;
      const e = { ...raw };
      if (!e.pitfalls) e.pitfalls = DEF_PIT;
      if (!e.pitfalls_en) e.pitfalls_en = DEF_PIT_EN;
      if (!e.vbt_target) e.vbt_target = "离心控制 2-3 秒 | 顶峰停顿";
      if (!e.vbt_target_en) e.vbt_target_en = "2–3s controlled eccentric | Peak pause";
      if (!e.default_rx) e.default_rx = "3组 × 8-12次 | 休90s";
      if (!e.default_rx_en) e.default_rx_en = "3 sets × 8–12 reps | Rest 90s";
      if (!e.load_formula) e.load_formula = { type: "rpe", label: "RPE 8" };
      if (!e.video_query && e.en_name) e.video_query = e.en_name + " exercise form tutorial";
      if (e.schema_version === undefined) e.schema_version = 2;
      if (e.cold_conflict === undefined) e.cold_conflict = false;
      if (e.rig_verified === undefined) e.rig_verified = false;

      return e;
    });
  },
  async decodeExercises(sa) {
    if (Array.isArray(sa.exercises) && sa.exercises.length) {
      return this.rehydrateExercises(sa.exercises);
    }
    if (typeof sa.exercises_gz_b64 === "string" && sa.exercises_gz_b64.length > 20) {
      const bin = atob(sa.exercises_gz_b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (typeof DecompressionStream === "function") {
        const ds = new DecompressionStream("gzip");
        const stream = new Blob([bytes]).stream().pipeThrough(ds);
        const text = await new Response(stream).text();
        return this.rehydrateExercises(JSON.parse(text));
      }
      throw new Error("当前浏览器版本过旧，不支持原生 gzip 解压，请升级 iOS Safari >= 16.4");
    }
    return [];
  },
  recordCustomExercise(ex) {
    if (!isStandalone() || !ex || !ex.id) return;
    const list = this.read("customEx", []);
    const idx = list.findIndex(x => x.id === ex.id);
    if (idx >= 0) list[idx] = ex; else list.unshift(ex);
    this.write("customEx", list);
  },
  recordDeletedExercise(exId) {
    if (!isStandalone() || !exId) return;
    const dels = new Set(this.read("deletedEx", []));
    dels.add(exId);
    this.write("deletedEx", Array.from(dels));
    const list = this.read("customEx", []).filter(x => x.id !== exId);
    this.write("customEx", list);
  },
  buildFullSyncPayload() {
    const customEx = isStandalone() ? this.read("customEx", []) : [];
    const deletedEx = isStandalone() ? this.read("deletedEx", []) : [];
    return {
      schema: "apex_full_sync_v2",
      exported_at: localStamp(),
      source: isStandalone() ? "standalone_full_os_v7" : "desktop_os_v7",
      source_export_id: window.__APEX_STANDALONE__?.export_id || null,
      mesocycle: APP.mesocycle,
      profile: APP.profile,
      session_state: { checked: APP.checked, telemetry: APP.telemetry, auto: APP.auto },
      logs: APP.logs,
      custom_exercises: customEx,
      deleted_ex_ids: deletedEx
    };
  }
};
const EQUIP_LABELS_EN = {
  all: "All Equipment",
  barbell: "🏋️ Barbell",
  dumbbell: "💪 Dumbbell / KB",
  cable: "⛓️ Cable",
  machine: "⚙️ Machine",
  bodyweight: "🤸 Bodyweight",
  specialty: "🧗 Specialty (Hang/ATG/Cardio)"
};
const DOMAIN_LABELS_EN = {
  all: "All Domains",
  vbt: "📡 VBT Strength",
  hypertrophy: "🦍 Hypertrophy",
  atg: "🦵 ATG Mobility",
  climbing: "🧗 Climbing & Fingers",
  tendon: "🛡️ Tendon & Pulleys",
  bone: "🦴 Osteogenic Bone",
  cardio: "❤️ Cardio Z2/4/5"
};
const PATTERN_EN = {
  "水平推": "Horizontal Push", "垂直推": "Vertical Push", "水平拉": "Horizontal Pull",
  "垂直拉": "Vertical Pull", "肩胛稳定": "Scapular Stability", "膝主导": "Knee-Dominant",
  "髋主导": "Hip Hinge", "核心抗旋": "Core Anti-Rotation", "核心抗侧屈": "Core Anti-Lateral",
  "全身冲击": "Lower Plyo / Bone", "上肢冲击": "Upper Plyo / Bone", "末端关节": "Distal / Tendon",
  "专项攀岩": "Climbing Specific", "能量系统": "Energy Systems", "灵活": "Mobility", "恢复": "Recovery", "康复": "Rehab"
};
const CNS_EN = { "高": "High", "中": "Med", "低": "Low" };
const GRIP_EN = { "高": "High", "中": "Med", "低": "Low", "强制助力带": "Straps Req." };

const CLIMB_GRADES = [
  { font: "f5b",  v: "V1",  tier: "foundation",   benchHangPct: 105, benchPullPct: 8,  allowMaxHang: false, hangEdgeMm: 25, hangPctMvc: 0.55, hangSets: 3, projMin: 60, projRest: "2-3m", pulleyMult: 0.75, backMult: 0.82, cnsMult: 0.80, pulleyTauMult: 0.86 },
  { font: "f5c",  v: "V2",  tier: "foundation",   benchHangPct: 110, benchPullPct: 12, allowMaxHang: false, hangEdgeMm: 25, hangPctMvc: 0.60, hangSets: 3, projMin: 60, projRest: "2-3m", pulleyMult: 0.80, backMult: 0.85, cnsMult: 0.84, pulleyTauMult: 0.90 },
  { font: "f6a",  v: "V3",  tier: "foundation",   benchHangPct: 115, benchPullPct: 16, allowMaxHang: false, hangEdgeMm: 25, hangPctMvc: 0.65, hangSets: 3, projMin: 65, projRest: "2-3m", pulleyMult: 0.86, backMult: 0.88, cnsMult: 0.88, pulleyTauMult: 0.94 },
  { font: "f6a+", v: "V3+", tier: "foundation",   benchHangPct: 120, benchPullPct: 20, allowMaxHang: false, hangEdgeMm: 22, hangPctMvc: 0.70, hangSets: 3, projMin: 65, projRest: "3m",   pulleyMult: 0.90, backMult: 0.92, cnsMult: 0.92, pulleyTauMult: 0.96 },
  { font: "f6b",  v: "V4",  tier: "intermediate", benchHangPct: 124, benchPullPct: 25, allowMaxHang: true,  hangEdgeMm: 20, hangPctMvc: 0.85, hangSets: 4, projMin: 70, projRest: "3m",   pulleyMult: 0.94, backMult: 0.95, cnsMult: 0.95, pulleyTauMult: 0.98 },
  { font: "f6b+", v: "V4+", tier: "intermediate", benchHangPct: 128, benchPullPct: 30, allowMaxHang: true,  hangEdgeMm: 20, hangPctMvc: 0.87, hangSets: 4, projMin: 70, projRest: "3-4m", pulleyMult: 0.97, backMult: 0.98, cnsMult: 0.98, pulleyTauMult: 0.99 },
  { font: "f6c",  v: "V5",  tier: "intermediate", benchHangPct: 132, benchPullPct: 35, allowMaxHang: true,  hangEdgeMm: 20, hangPctMvc: 0.90, hangSets: 4, projMin: 75, projRest: "3-4m", pulleyMult: 1.00, backMult: 1.00, cnsMult: 1.00, pulleyTauMult: 1.00 },
  { font: "f6c+", v: "V5+", tier: "intermediate", benchHangPct: 138, benchPullPct: 40, allowMaxHang: true,  hangEdgeMm: 20, hangPctMvc: 0.90, hangSets: 4, projMin: 75, projRest: "3-4m", pulleyMult: 1.05, backMult: 1.03, cnsMult: 1.04, pulleyTauMult: 1.04 },
  { font: "f7a",  v: "V6",  tier: "advanced",     benchHangPct: 145, benchPullPct: 46, allowMaxHang: true,  hangEdgeMm: 20, hangPctMvc: 0.91, hangSets: 4, projMin: 75, projRest: "4m",   pulleyMult: 1.10, backMult: 1.06, cnsMult: 1.08, pulleyTauMult: 1.08 },
  { font: "f7a+", v: "V7",  tier: "advanced",     benchHangPct: 152, benchPullPct: 52, allowMaxHang: true,  hangEdgeMm: 18, hangPctMvc: 0.92, hangSets: 5, projMin: 80, projRest: "4m",   pulleyMult: 1.15, backMult: 1.10, cnsMult: 1.12, pulleyTauMult: 1.12 },
  { font: "f7b",  v: "V8",  tier: "advanced",     benchHangPct: 160, benchPullPct: 58, allowMaxHang: true,  hangEdgeMm: 18, hangPctMvc: 0.92, hangSets: 5, projMin: 80, projRest: "4-5m", pulleyMult: 1.20, backMult: 1.13, cnsMult: 1.16, pulleyTauMult: 1.16 },
  { font: "f7b+", v: "V8+", tier: "advanced",     benchHangPct: 166, benchPullPct: 64, allowMaxHang: true,  hangEdgeMm: 18, hangPctMvc: 0.93, hangSets: 5, projMin: 80, projRest: "4-5m", pulleyMult: 1.24, backMult: 1.16, cnsMult: 1.20, pulleyTauMult: 1.20 },
  { font: "f7c",  v: "V9",  tier: "elite",        benchHangPct: 173, benchPullPct: 70, allowMaxHang: true,  hangEdgeMm: 16, hangPctMvc: 0.93, hangSets: 5, projMin: 85, projRest: "5m",   pulleyMult: 1.28, backMult: 1.18, cnsMult: 1.24, pulleyTauMult: 1.24 },
  { font: "f7c+", v: "V10", tier: "elite",        benchHangPct: 180, benchPullPct: 76, allowMaxHang: true,  hangEdgeMm: 15, hangPctMvc: 0.94, hangSets: 5, projMin: 85, projRest: "5m",   pulleyMult: 1.32, backMult: 1.20, cnsMult: 1.28, pulleyTauMult: 1.27 },
  { font: "f8a",  v: "V11", tier: "elite",        benchHangPct: 188, benchPullPct: 82, allowMaxHang: true,  hangEdgeMm: 15, hangPctMvc: 0.94, hangSets: 5, projMin: 90, projRest: "5m",   pulleyMult: 1.36, backMult: 1.22, cnsMult: 1.32, pulleyTauMult: 1.30 },
  { font: "f8a+", v: "V12", tier: "elite",        benchHangPct: 196, benchPullPct: 88, allowMaxHang: true,  hangEdgeMm: 14, hangPctMvc: 0.95, hangSets: 5, projMin: 90, projRest: "5m",   pulleyMult: 1.40, backMult: 1.24, cnsMult: 1.35, pulleyTauMult: 1.33 }
];

const ClimbGradeEngine = {
  get(profile) {
    const p = profile || APP?.profile || {};
    const key = String(p.climb_grade || "f6c").toLowerCase();
    let idx = CLIMB_GRADES.findIndex(g => g.font === key);
    if (idx < 0) idx = 6; // f6c default
    const cur = CLIMB_GRADES[idx];
    const project = CLIMB_GRADES[Math.min(CLIMB_GRADES.length - 1, idx + 1)];
    const flash = CLIMB_GRADES[Math.max(0, idx - 2)];
    const volHigh = CLIMB_GRADES[Math.max(0, idx - 1)];

    const bw = Math.max(40, Number(p.bw || 80));
    const userHangPct = Number(p.max_hang_20mm_pct_bw || 135);
    const userPullPct = Math.round((Number(p.weighted_pullup_1rm_added || 35) / bw) * 100);
    const hangDelta = Math.round(userHangPct - project.benchHangPct);
    const pullDelta = Math.round(userPullPct - project.benchPullPct);

    let diagZh = "", diagEn = "";
    if (!cur.allowMaxHang) {
      diagZh = `基础进阶期 (${cur.font}/${cur.v})：已自动屏蔽 90% 极限挂板，改为低载滑轮营养泵 + 脚法技术局护指`;
      diagEn = `Foundation (${cur.font}/${cur.v}): 90% Max Hang auto-blocked to protect pulleys → Density Hang + footwork focus`;
    } else if (hangDelta < -6 && pullDelta < -6) {
      diagZh = `冲刺 ${project.font}(${project.v}) 诊断：指力(${hangDelta}%BW)与拉力(${pullDelta}%BW)均低于基准，优先保 ${cur.hangEdgeMm}mm 挂板 + 负重引体`;
      diagEn = `For ${project.font}(${project.v}): Finger (${hangDelta}%BW) & Pull (${pullDelta}%BW) below benchmark — prioritize ${cur.hangEdgeMm}mm hangs & weighted pull-ups`;
    } else if (hangDelta < -6) {
      diagZh = `冲刺 ${project.font}(${project.v}) 诊断：指力为主要瓶颈 (差 ${Math.abs(hangDelta)}%BW)，建议保持 ${cur.hangEdgeMm}mm @ ${Math.round(cur.hangPctMvc*100)}% 挂板`;
      diagEn = `For ${project.font}(${project.v}): Finger strength is the limiter (${hangDelta}%BW) — keep ${cur.hangEdgeMm}mm @ ${Math.round(cur.hangPctMvc*100)}% hangs`;
    } else if (pullDelta < -6) {
      diagZh = `冲刺 ${project.font}(${project.v}) 诊断：指力已达标，上肢垂直拉力略弱 (${pullDelta}%BW)，保持负重/爆发引体`;
      diagEn = `For ${project.font}(${project.v}): Fingers ready; pulling power lags (${pullDelta}%BW) — keep weighted/explosive pull-ups`;
    } else {
      diagZh = `冲刺 ${project.font}(${project.v}) 诊断：指力(+${Math.max(0,hangDelta)}%)与拉力(+${Math.max(0,pullDelta)}%)均达标！瓶颈在墙面技术/脚法/线路转换`;
      diagEn = `For ${project.font}(${project.v}): Fingers (+${Math.max(0,hangDelta)}%) & Pull (+${Math.max(0,pullDelta)}%) exceed benchmark — focus on wall movement & tactics!`;
    }

    return {
      idx, cur, project, flash, volHigh,
      userHangPct, userPullPct, hangDelta, pullDelta,
      diagZh, diagEn,
      tierLabelZh: { foundation: "基础护指期", intermediate: "中阶突破期", advanced: "高阶表现期", elite: "精英极限期" }[cur.tier],
      tierLabelEn: { foundation: "Foundation", intermediate: "Intermediate", advanced: "Advanced", elite: "Elite" }[cur.tier]
    };
  }
};

function isEn() { return APP.lang === "en"; }
function t(zh, en) { return APP.lang === "en" ? en : zh; }
function wkName(idx) { return APP.lang === "en" ? (WEEKDAY_NAMES_EN[idx] || "") : (WEEKDAY_NAMES[idx] || ""); }
function exName(ex) { return !ex ? "" : (APP.lang === "en" ? (ex.en_name || ex.name) : ex.name); }
function exSub(ex) { return !ex ? "" : (APP.lang === "en" ? ex.name : ex.en_name); }
function eqLabel(k) { return APP.lang === "en" ? (EQUIP_LABELS_EN[k] || EQUIP_LABELS[k] || k) : (EQUIP_LABELS[k] || k); }
function domLabel(k) { return APP.lang === "en" ? (DOMAIN_LABELS_EN[k] || DOMAIN_LABELS[k] || k) : (DOMAIN_LABELS[k] || k); }
function patLabel(p) { return APP.lang === "en" ? (PATTERN_EN[p] || p) : p; }
function cnsLabel(c) { return APP.lang === "en" ? (CNS_EN[c] || c) : c; }
function gripLabel(g) { return APP.lang === "en" ? (GRIP_EN[g] || g) : g; }

const GRAPHICS_HUD_EN = {
  "ECCENTRIC 离心控制": "ECCENTRIC CONTROL",
  "BOTTOM PAUSE 底部停顿": "BOTTOM PAUSE",
  "PAUSE 底部停顿": "BOTTOM PAUSE",
  "CONCENTRIC 爆发向心": "EXPLOSIVE CONCENTRIC",
  "CONCENTRIC 爆发拉起": "EXPLOSIVE PULL",
  "CONCENTRIC 垂直过头推": "OVERHEAD PRESS",
  "CONCENTRIC 2s 抬起": "CONCENTRIC 2s LIFT",
  "CONCENTRIC 倒走滑液灌注": "REVERSE SLED · ZERO ECCENTRIC",
  "CONCENTRIC 抬踵": "CONCENTRIC CALF RAISE",
  "CONCENTRIC JUMP 爆发上箱": "EXPLOSIVE BOX JUMP",
  "LOCKOUT 顶峰锁定": "TOP LOCKOUT",
  "LOCKOUT 穿窗锁定": "OVERHEAD LOCKOUT",
  "LOCKOUT 顶峰夹臀": "GLUTE LOCKOUT",
  "WINDOW LOCKOUT 穿窗锁定": "OVERHEAD LOCKOUT",
  "PRE-TENSION 预紧杠铃": "BAR PRE-TENSION",
  "PRE-TENSION 预紧": "PRE-TENSION",
  "CONTROLLED LOWER 控速下放": "CONTROLLED LOWER",
  "LOWER 控速下放": "CONTROLLED LOWER",
  "ECCENTRIC 4.0s 慢离心下放": "SLOW ECCENTRIC 4.0s",
  "ECCENTRIC 4.0s 慢离心": "SLOW ECCENTRIC 4.0s",
  "ECCENTRIC 控速回落": "CONTROLLED ECCENTRIC",
  "SLOW ECCENTRIC 4.5s 极慢离心": "SLOW ECCENTRIC 4.5s",
  "SLOW ECCENTRIC 4.5s 离心": "SLOW ECCENTRIC 4.5s",
  "ASSISTED LIFT 辅助抬起": "ASSISTED LIFT",
  "COUNTERMOVEMENT 蓄力": "COUNTERMOVEMENT",
  "SHALLOW DIP 浅蹲蓄力": "SHALLOW DIP",
  "SHALLOW DIP 浅蹲驱动": "SHALLOW DIP DRIVE",
  "DRIVE 60%腿→20%髋→20%臂": "DRIVE: 60% LEG → 20% HIP → 20% ARM",
  "RECOVERY 慢速滑回恢复": "SLOW RECOVERY SLIDE",
  "RECOVERY 慢速滑回": "SLOW RECOVERY",
  "STEP OFF 迈出落体": "STEP OFF BOX",
  "FREEFALL 自由落体": "FREEFALL",
  "FREEFALL 落体": "FREEFALL",
  "IMPACT 5.2×BW 成骨冲击!": "IMPACT 5.2×BW OSTEOGENIC!",
  "ELASTIC REBOUND 快速回弹": "ELASTIC REBOUND",
  "REBOUND 快速回弹": "ELASTIC REBOUND",
  "SOFT LANDING 稳态缓冲": "SOFT LANDING",
  "SOFT LAND 缓冲": "SOFT LANDING",
  "TOP HOLD 1s 顶峰": "TOP HOLD 1s",
  "PEAK SQUEEZE 顶峰挤压": "PEAK SQUEEZE",
  "EXTERNAL ROTATION 外旋顶峰": "EXTERNAL ROTATION PEAK",
  "ANTI-ROTATION 抗旋停顿 3s": "ANTI-ROTATION HOLD 3s",
  "ISOMETRIC 静力锁死 45s": "ISOMETRIC HOLD 45s",
  "ISOMETRIC 内收肌静力撑": "ADDUCTOR ISO HOLD",
  "PACKED SCAPULA 沉肩抗侧屈": "PACKED SCAPULA CARRY",
  "PARASYMPATHETIC 副交感修复": "PARASYMPATHETIC RECOVERY",
  "PROPRIOCEPTION 本体感觉锁": "PROPRIOCEPTION BALANCE",
  "THORACIC OPEN 胸椎打开": "THORACIC ROTATION OPEN",
  "DEEP MOBILITY 深度开髋": "DEEP HIP MOBILITY",
  "GERMAN HANG 伸展": "GERMAN HANG STRETCH",
  "RTO 外旋静力撑起": "RTO RING SUPPORT HOLD",
  "20mm 半扣悬垂 ACTIVE": "20mm HALF-CRIMP ACTIVE",
  "DEADPOINT 抓大斜面": "DEADPOINT SLOPER CATCH",
  "HIP-TO-WALL 贴壁发力": "HIP-TO-WALL DRIVE",
  "HIP SINK 沉髋": "HIP SINK",
  "HINGE 铰链": "HIP HINGE",
  "JUMP 爆发上箱": "EXPLOSIVE JUMP",
  "LOAD 蓄力": "LOAD",
  "QUIET LAND · 走下箱": "QUIET LAND · STEP DOWN",
  "ZONE 2 178 SPM 轻松跑": "ZONE 2 · 178 SPM EASY RUN",
  "ZONE 2 85 RPM 稳态": "ZONE 2 · 85 RPM STEADY",
  "20mm 半扣 · 严禁全扣": "20mm Half-Crimp · No Full Crimp",
  "20° 仰角 · 重心贴壁": "20° Overhang · Hips Close",
  "25s / 侧 · 严禁掉胯": "25s / Side · Keep Hips Level",
  "40% 双脚踩地胶原重塑": "40% Foot-on-Floor Remodel",
  "65–72% HRmax · 鼻呼吸": "65–72% HRmax · Nasal",
  "90° 锁臂停顿": "90° Lock-off Hold",
  "Alfredson 4.5s 护跟腱": "Alfredson 4.5s Achilles",
  "★ 严格双脚踩地 · 40% 拉力": "★ Feet on Floor · 40% Load",
  "★ 精确 65° 屈膝 · 75% MVC": "★ Exact 65° Knee · 75% MVC",
  "🔒 助力带保护指屈肌": "🔒 Straps Protect Fingers",
  "🔒 强制佩戴助力带": "🔒 Straps Required",
  "全程恒定张力": "Constant Tension",
  "前倾 15° 偏重下胸": "15° Lean · Lower Chest",
  "前膝过脚尖 · 全屈膝": "Knees Over Toes · Full Flex",
  "单侧抗侧屈": "Unilateral Anti-Lateral",
  "卷骨盆举腿 · 零晃动": "Posterior Tilt · No Swing",
  "双侧 35s 沉肩": "35s Packed Shoulders",
  "垂直杠铃轨迹": "Vertical Bar Path",
  "平板推胸": "Flat Chest Press",
  "底端停顿 1.0s": "1.0s Chest Pause",
  "弧线拉向髋部": "Arc Row to Hip",
  "强化髋屈肌踩高脚": "High-Step Hip Flexors",
  "手腕拉至比手肘更靠后": "Wrists Behind Elbows",
  "抱石贴壁青蛙髋": "Frog-Hip Wall Mobility",
  "抵抗侧向扭力 · 防开门": "Anti-Rotation · Stop Barn-Door",
  "拉高次日 HRV": "Boosts Next-Day HRV",
  "无离心 · 零 DOMS 热身": "Zero Eccentric · No DOMS",
  "极慢离心 4–5s": "Slow 4–5s Eccentric",
  "核心刚性绷直": "Braced Rigid Core",
  "爆发伸髋 RFD": "Explosive Hip RFD",
  "肘贴体侧向裤袋拉": "Elbows Back to Hip Pocket",
  "肩前囊深度可控伸展": "Controlled Anterior Capsule",
  "背阔全行程拉伸": "Full Lat Stretch ROM",
  "胸口主动找杠": "Chest-to-Bar Drive",
  "赤脚盲踩稳定": "Barefoot Proprioception",
  "跟腱弹簧刚性": "Achilles Spring Stiffness",
  "过头穿窗锁死": "Overhead Window Lockout",
  "锁定大臂 · 离心3s": "Pinned Elbows · 3s Ecc",
  "锁定肘位孤立三头": "Locked Elbows · Triceps",
  "锁肘沉肩 20–30s": "Locked Elbows 20–30s",
  "锁膝极致勾脚尖": "Locked Knees · Full Dorsi",
  "防攀岩内外侧肘痛": "Climber's Elbow Prehab",
  "零脊柱轴向压迫 · 不锁膝": "Zero Axial Load · Soft Lock",
  "静音落箱 · 步走下箱": "Quiet Land · Step Down",
  "顶峰前锯肌推远": "Top Protraction Plus",
  "顶峰夹臀停顿 2s": "2s Glute Peak Hold",
  "骨盆压紧垫面 · 勾脚尖": "Hips Down · Dorsiflexed",
  "髋部垂直驱动": "Vertical Hip Drive",
  "高步频轻落地 · 鼻呼吸": "High Cadence · Nasal",
  "65° 屈膝": "65° Knee",
  "A2 滑轮": "A2 Pulley",
  "A4 滑轮": "A4 Pulley",
  "★ 髌腱机械张力峰值区: 60°–70°": "★ Peak Patellar Tendon Zone: 60°–70°",
  "• 负荷: 70–80% MVC (3-5RM重载)": "• Load: 70–80% MVC (Heavy 3–5RM)",
  "• 时长: 静力锁死 45s × 3组": "• Duration: 45s Static Hold × 3 sets",
  "• 呼吸: 平稳胸腹呼吸严禁憋气": "• Breathing: Steady, no Valsalva",
  "✓ 严格双脚踩地 (40%拉力)": "✓ Feet on Floor (40% Load)",
  "• 流体剪切力促进滑轮胶原修复": "• Shear flow stimulates pulley repair",
  "⚡ 极限神经募集 (85–95%MVC)": "⚡ Max Neural Drive (85–95% MVC)",
  "• 严格半扣 PIP 90° (或三指拖)": "• Strict Half-Crimp 90° / 3F Drag",
  "✕ 严禁大拇指压食指全扣!": "✕ NO Full-Crimp Thumb Lock!",
  "• 组间强制满休 3 分钟": "• Mandatory 3-min full rest",
  "副交感神经深度修复": "Deep Parasympathetic Reset",
  "15–20 分钟平躺闭眼导引 · 显著下调皮质醇拉高次日 HRV": "15–20m NSDR protocol · Lowers cortisol & boosts HRV",
  "肘锁膝顶 · 4s慢离心外旋": "Elbow on Knee · 4s Ecc Ext Rot",
  "45°斜凳伏卧 · 拇指朝上Y举": "45° Prone Incline · Thumb-Up Y-Raise",
  "30°胸托斜凳 · 宽弧后束飞鸟": "30° Prone Bench · Wide Rear Delt Arc",
  "Y — 下斜方上举": "Y — LOWER TRAPS OVERHEAD",
  "T — 中背水平外展": "T — RHOMBOIDS HORIZONTAL",
  "W — 肩胛后缩外旋": "W — SCAPULAR RETRACTION",
  "L — 90° 肩袖外旋": "L — 90° EXTERNAL ROTATION",
  "四平面肩袖稳定激活": "4-Plane Scapular & Cuff Activation",
  "LOAD 胸前蓄力": "LOAD AT CHEST",
  "EXPLOSIVE PASS 爆发撞墙推射!": "EXPLOSIVE WALL CHEST PASS!",
  "WALL IMPACT 桡骨高应变率!": "WALL IMPACT · RADIUS OSTEOGENIC!",
  "ELASTIC CATCH 软肘弹性缓冲": "ELASTIC CATCH · SOFT ELBOWS",
  "3–5kg 药球 · 护腕中立位": "3–5kg Medball · Neutral Wrists",
  "OVERHEAD EXTEND 过头完全伸展": "OVERHEAD FULL EXTENSION",
  "EXPLOSIVE SLAM 爆发下砸!": "EXPLOSIVE OVERHEAD SLAM!",
  "FLOOR IMPACT 零腕冲击成骨": "FLOOR IMPACT · ZERO WRIST LOAD",
  "RESET 屈髋拾球": "RESET · HINGE PICKUP",
  "4–8kg 砸球 · 零手腕冲击": "4–8kg Slam Ball · Wrist-Safe",
  "EXPLOSIVE LIFT-OFF 离箱 10cm!": "EXPLOSIVE LIFT-OFF 10cm!",
  "SOFT CATCH 弹性缓冲着陆": "ELASTIC SOFT CATCH ON BOX",
  "50cm高箱 · 护腕TFCC成骨": "50cm Box · TFCC-Safe Osteogenic",
  "COUCH STRETCH 骨盆后倾开髋": "COUCH STRETCH · POSTERIOR TILT",
  "后膝落地 · 挤压后臀不塌腰": "Rear Knee Down · Squeeze Glute",
  "ANKLE DRIVE 膝过脚尖背屈": "ANKLE DRIVE · KNEE PAST TOES",
  "脚跟死贴地面 · 2s末端停顿": "Heel Glued Flat · 2s End Pause",
  "POLIQUIN STEP 轻点脚跟": "POLIQUIN STEP · LIGHT HEEL KISS",
  "V.M.O 孤立 · 自由腿勾脚尖": "VMO Isolation · Dorsiflexed Free Leg",
  "SEATED SOLEUS 坐姿比目鱼肌": "SEATED SOLEUS CALF RAISE",
  "屈膝90° · 2s底端跟腱拉伸": "90° Knees · 2s Bottom Stretch",
  "90/90 WINDSHIELD 髋内外旋": "90/90 WINDSHIELD HIP ROTATION",
  "脊柱挺直 · 双膝同步内外旋": "Tall Spine · Smooth 90/90 Switch",
  "ADDUCTOR SQUEEZE 坐姿内收": "SEATED ADDUCTOR SQUEEZE",
  "1s 顶峰夹紧 · 护髋防拉伤": "1s Peak Squeeze · Stemming Power",
  "HIP AIRPLANE 骨盆开合抗旋": "HIP AIRPLANE · PELVIC ROTATION",
  "单腿铰链 · 慢速开合骨盆": "Single-Leg Hinge · Open/Close Pelvis",
  "INCLINE STRETCH 长头深度拉伸": "INCLINE LONG-HEAD STRETCH",
  "大臂垂于躯干后侧 · 3s离心": "Elbows Behind Torso · 3s Ecc",
  "CHEST-SUPPORTED 胸贴斜凳划船": "CHEST-SUPPORTED PRONE ROW",
  "零下背代偿 · 1.5s顶峰夹背": "Zero Lumbar Load · 1.5s Peak Squeeze",
  "3-POINT BENCH 支撑单臂划船": "3-POINT BENCH ONE-ARM ROW",
  "PEC DECK 坐姿蝴蝶机夹胸": "SEATED PEC DECK FLY",
  "坐姿孤立 · 顶峰挤压1s": "Seated Isolation · 1s Peak Squeeze",
  "HACK SLED 45° 靠背滑轨深蹲": "45° HACK SQUAT SLED",
  "下背贴紧靠垫 · 全幅度屈膝": "Low Back Flat · Full Knee Flex",
  "MACHINE PULLOVER 坐姿肘垫拉举": "SEATED MACHINE LAT PULLOVER",
  "零握力耗损 · 纯背阔孤立": "Zero Grip Fatigue · Pure Lat Isolation",
  "OVERCOMING ISO 单臂指力块拉": "OVERCOMING ISO BLOCK PULL",
  "双脚踩带 · 3–5s 极限上拉": "Feet on Strap · 3–5s Max Pull",
  "掌心朝上 · 4s 极慢腕屈离心": "Palm-Up · 4s Slow Wrist Flex Ecc",
  "掌心朝下 · 4s 极慢腕伸离心": "Palm-Down · 4s Slow Wrist Ext Ecc",
  "前臂 180° 旋前↔旋后慢控": "Forearm 180° Pronation ↔ Supination",
  "PILATES HUNDRED 核心床分节控制": "REFORMER PILATES · CORE CONTROL",
  "骨盆中立 · 肋间呼吸配合": "Neutral Pelvis · Ribcage Breathing",
  "ZONE 2 ELLIPTICAL 零冲击椭圆机": "ZONE 2 ELLIPTICAL · ZERO IMPACT",
  "上下肢协同 · 65–72% HRmax": "Full-Body Sync · 65–72% HRmax",
  "GHR 伸髋+屈膝双重装甲": "GHR · Glute + Hamstring Armor",
  "PRONATION 旋前慢控": "PRONATION CONTROL",
  "SUPINATION 旋后慢控": "SUPINATION CONTROL"
};

function hudTx(str) {
  if (!str || !isEn()) return str;
  if (GRAPHICS_HUD_EN[str]) return GRAPHICS_HUD_EN[str];
  let s = String(str);
  s = s.replace(/^膝屈曲\s*/, "Knee Flex ")
       .replace(/^髋铰链:\s*/, "Hip Hinge: ")
       .replace(/^胸椎旋转:\s*/, "Thoracic Rot: ")
       .replace(/^外展角:\s*/, "Abduction: ")
       .replace(/^上斜\s*/, "Incline ")
       .replace(/^深度:\s*/, "Depth: ")
       .replace(/^前倾:\s*/, "Lean: ").replace(/^外旋角:\s*/, "Ext Rot: ").replace(/· 肘恒定90°/, "· Elbow 90°").replace(/^前臂旋转\s*/, "Forearm Rot ")
       .replace(/· 轻勾手柄/, "· Light Hook Grip");
  if (/[\u4e00-\u9fff]/.test(s)) {
    const ex = BioRig3D.ex;
    if (ex) return `${ex.en_name || ex.name} · ${patLabel(ex.pattern || "")}`;
  }
  return s;
}

/* =========================================================
   CONSTANTS, BLUEPRINT MODULES, RECOVERY MODALITIES & LANDMARKS
   ========================================================= */
const WEEKDAY_NAMES = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

const EQUIP_LABELS = {
  all: "全部器械",
  barbell: "🏋️ 自由重量-杠铃",
  dumbbell: "💪 哑铃 / 壶铃",
  cable: "⛓️ 绳索",
  machine: "⚙️ 固定器械",
  bodyweight: "🤸 自重",
  specialty: "🧗 专项(指力/ATG/心肺)"
};
const DOMAIN_LABELS = {
  all: "全部体系",
  vbt: "📡 VBT 绝对力量",
  hypertrophy: "🦍 纯增肌",
  atg: "🦵 ATG 全幅度",
  climbing: "🧗 攀岩与指力",
  tendon: "🛡️ 肌腱与滑轮",
  bone: "🦴 骨密度冲击",
  cardio: "❤️ 心肺 Z2/4/5"
};

const DOMAIN_META = [
  { key: "vbt",         name: "📡 VBT 绝对力量",   cnsWeight: 1.35, color: "#38bdf8", mvDesc: "MV(1): 2组×3次@82% 仅维持神经募集", peakDesc: "MRV(10): 4组×2-4次@88-92% + 爆发引体/借力推 + 严格10-15%掉速" },
  { key: "hypertrophy", name: "🦍 纯增肌肥大",     cnsWeight: 1.15, color: "#a855f7", mvDesc: "MV(1): 胸5/背4/肩4组维持肌肉量",     peakDesc: "MRV(10): 胸14-16/肩13-15组 + 下肢日上肢微量给药(2x/周)" },
  { key: "climbing",    name: "🧗 攀岩与指力",     cnsWeight: 1.30, color: "#10b981", mvDesc: "MV(1): 每周1次技术局 + 40%滑轮悬垂",  peakDesc: "MRV(10): 抱石容量 + 巅峰f6c+ Project + 20mm极限悬垂/锁臂" },
  { key: "atg",         name: "🦵 ATG 关节全幅度", cnsWeight: 0.70, color: "#22d3ee", mvDesc: "MV(1): 倒走热身 + 爬前蜥蜴转体",      peakDesc: "MRV(10): 斜板分腿蹲 + 胫骨前肌 + Trap-3 + 肩外旋 + 坐姿早安 + Pancake" },
  { key: "tendon",      name: "🛡️ 肌腱滑轮重塑",   cnsWeight: 0.65, color: "#34d399", mvDesc: "MV(1): 髌腱等长2组 + 40%踩地悬垂",    peakDesc: "MRV(10): 髌腱3组 + 4.5s离心提踵 + 前臂屈伸/旋前旋后 + 哥本哈根" },
  { key: "bone",        name: "🦴 上下肢骨密度冲击", cnsWeight: 0.85, color: "#f59e0b", mvDesc: "MV(1): 恢复日 Pogo + 砸球各 2 组维持", peakDesc: "MRV(10): 下肢30cm跳深/多向跳 + 上肢药球胸推/高箱爆发推 PAP (上下肢双靶点)" },
  { key: "cardio",      name: "❤️ 心肺 Zone 2/4/5",cnsWeight: 1.00, color: "#fb7185", mvDesc: "MV(1): Z2单车35分钟基底维持",         peakDesc: "MRV(10): Z2 60m + C2 Z4/Z5双周交替 + 恢复日Z2跑50m" }
];

// Atomic Composable Training Modules (Each day can stack multiple modules freely!)
const MODULE_CATEGORIES = [
  { key: "strength", short: "🏋️ 力量",     short_en: "🏋️ Strength",  label: "🏋️ 力量与增肌 (Strength / Hypertrophy)" },
  { key: "climb",    short: "🧗 攀岩",     short_en: "🧗 Climbing",  label: "🧗 攀岩与指力 (Climbing / Fingers)" },
  { key: "cardio",   short: "❤️ 心肺",     short_en: "❤️ Cardio",    label: "❤️ 心肺能量系统 (Cardio Z2 / Z4 / Z5)" },
  { key: "atg",      short: "🛡️ ATG/肌腱", short_en: "🛡️ ATG/Bone", label: "🛡️ ATG · 肌腱 · 骨密度 (ATG / Tendon / Bone)" },
  { key: "mobility", short: "🧘 恢复/灵活", short_en: "🧘 Mob/Rest",  label: "🧘 灵活 · 普拉提 · 休息 (Mobility / Rest)" }
];

const TRAINING_MODULES = {
  // Strength / Hypertrophy
  lower_ab:         { cat: "strength", short: "🏋️ 下肢·A/B交替",   label: "🏋️ 下肢力量·A蹲/B拉交替 (VBT主项+辅项)",   strength: true,  lower: true,  push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: false, dur: 40, rpe: 8.2 },
  lower_squat:      { cat: "strength", short: "🏋️ 下肢·深蹲主导",   label: "🏋️ 下肢·深蹲主导 (背蹲VBT+单边RDL+腿弯举)", strength: true,  lower: true,  push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: false, dur: 40, rpe: 8.2 },
  lower_hinge:      { cat: "strength", short: "🏋️ 下肢·硬拉主导",   label: "🏋️ 下肢·硬拉主导 (传统硬拉助力带+颈前蹲)",  strength: true,  lower: true,  push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: false, dur: 40, rpe: 8.3 },
  upper_ab:         { cat: "strength", short: "🦍 上肢推拉综合",    label: "🦍 上肢推拉综合 (A卧推/B OHP + 引体划船)",  strength: true,  lower: false, push: true,  pull: true,  climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: false, dur: 50, rpe: 8.0 },
  upper_push:       { cat: "strength", short: "💥 上肢推(胸/肩)",   label: "💥 纯上肢推 (卧推 + OHP + 上斜 + 侧平举)",  strength: true,  lower: false, push: true,  pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: false, dur: 45, rpe: 7.8 },
  upper_pull:       { cat: "strength", short: "🪝 上肢拉(背/臂)",   label: "🪝 纯上肢拉 (负重引体 + 划船 + 后束二头)",  strength: true,  lower: false, push: false, pull: true,  climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: false, dur: 42, rpe: 7.8 },
  full_body:        { cat: "strength", short: "⚡ 全身VBT复合",     label: "⚡ 全身 VBT 复合 (蹲/拉 + 推 + 引体)",      strength: true,  lower: true,  push: true,  pull: true,  climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: false, dur: 55, rpe: 8.0 },

  // Climbing & Fingers
  climb_tech:       { cat: "climb",    short: "🧗 抱石容量/技术",   label: "🧗 抱石技术/容量局 (静音脚法·不死磕)",      strength: false, lower: false, push: false, pull: true,  climb: true,  climbPeak: false, z2: false, hiit: false, tendon: false, rest: false, dur: 65, rpe: 6.5 },
  climb_peak:       { cat: "climb",    short: "🏔️ 巅峰抱石f6c+",   label: "🏔️ 巅峰抱石 Projecting (f6c+ 极限尝试)",   strength: false, lower: false, push: false, pull: true,  climb: true,  climbPeak: true,  z2: false, hiit: false, tendon: false, rest: false, dur: 75, rpe: 8.5 },
  hang_max:         { cat: "climb",    short: "🪵 20mm极限挂板",    label: "🪵 20mm 极限指力板 (90% MVC · 7s×4-5)",    strength: true,  lower: false, push: false, pull: false, climb: true,  climbPeak: true,  z2: false, hiit: false, tendon: true,  rest: false, dur: 20, rpe: 9.0 },
  hang_40:          { cat: "climb",    short: "🩹 40%踩地悬垂",     label: "🩹 40% 双脚踩地滑轮修复 (10s/50s×10)",     strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: true,  rest: true,  dur: 15, rpe: 4.0 },

  // Cardio (Independent — freely stackable onto Upper/Lower/Climb days!)
  cardio_z2_bike:   { cat: "cardio",   short: "🚴 Zone 2 单车",     label: "🚴 Zone 2 磁阻单车 / 椭圆机 (稳态鼻呼吸)",  strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: true,  hiit: false, tendon: false, rest: false, dur: 45, rpe: 4.5 },
  cardio_z2_run:    { cat: "cardio",   short: "🏃 Zone 2 轻松跑",   label: "🏃 Zone 2 户外轻松跑 (178步频·鼻呼吸)",     strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: true,  hiit: false, tendon: false, rest: false, dur: 45, rpe: 4.5 },
  cardio_z4:        { cat: "cardio",   short: "🚣 Zone 4 阈值C2",   label: "🚣 Zone 4 阈值 C2 划船 (8m做/4m休 ×3)",     strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: true,  tendon: false, rest: false, dur: 36, rpe: 8.5 },
  cardio_z5:        { cat: "cardio",   short: "🔥 Zone 5 VO2max",   label: "🔥 Zone 5 C2 划船间歇 (4×4 或 90s/60s)",    strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: true,  tendon: false, rest: false, dur: 28, rpe: 9.0 },
  cardio_hiit_ab:   { cat: "cardio",   short: "🚣🔥 C2 Z4/Z5交替",  label: "🚣🔥 C2 划船 A周Z4 / B周Z5 自动交替",       strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: true,  tendon: false, rest: false, dur: 32, rpe: 8.5 },

  // ATG / Tendon / Bone (Independent!)
  atg_lower:        { cat: "atg",      short: "🦵 ATG 膝踝全幅度",  label: "🦵 ATG 膝踝全幅度 (倒走雪橇+斜板分腿蹲)",   strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: true,  rest: false, dur: 18, rpe: 6.5 },
  patellar_iso:     { cat: "atg",      short: "🛡️ 髌腱65°等长",    label: "🛡️ 髌腱重载等长 (65°屈膝 45s×2-3组)",      strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: true,  rest: false, dur: 10, rpe: 7.5 },
  tendon_ecc:       { cat: "atg",      short: "🩹 跟腱/前臂离心",   label: "🩹 跟腱4.5s离心 + 前臂腕屈伸慢离心",        strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: true,  rest: false, dur: 12, rpe: 7.0 },
  bone_plyo:        { cat: "atg",      short: "🦴 下肢骨密度/PAP",  label: "🦴 下肢骨密度冲击/PAP (30cm跳深/多向跳 · 股骨颈/胫骨)", strength: true,  lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: false, dur: 10, rpe: 7.5 },
  bone_upper:       { cat: "atg",      short: "🦴 上肢骨密度/PAP",  label: "🦴 上肢骨密度冲击/PAP (药球胸推/高箱爆发推/砸球 · 桡骨远端/肱骨)", strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: false, dur: 8,  rpe: 6.5 },
  pogo_hops:        { cat: "atg",      short: "⚡ Pogo 弹性小跳",   label: "⚡ Pogo Hops 跟腱弹性微冲击 (2-3组)",       strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: true,  rest: true,  dur: 8,  rpe: 5.5 },

  // Mobility / Pilates / Rest
  mobility_flow:    { cat: "mobility", short: "🦎 爬前灵活/肩袖",   label: "🦎 灵活性热身 (蜥蜴转体 + 踝背屈 + YTWL)",  strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: true,  dur: 12, rpe: 4.0 },
  pilates_core:     { cat: "mobility", short: "🧘 普拉提+平衡",     label: "🧘 普拉提床 + 赤脚平衡 + 胫骨前肌/开髋",    strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: true,  dur: 55, rpe: 4.5 },
  nsdr_rest:        { cat: "mobility", short: "🛌 NSDR 被动休息",   label: "🛌 完全休息 + NSDR 副交感神经重置",         strength: false, lower: false, push: false, pull: false, climb: false, climbPeak: false, z2: false, hiit: false, tendon: false, rest: true,  dur: 20, rpe: 2.0 }
};

// Backward-compatible expansion for legacy v4.0–v4.4 single-module blueprints
const LEGACY_MODULE_EXPAND = {
  lower_power:      ["bone_plyo", "lower_ab", "atg_lower", "patellar_iso"],
  upper_push_pull:  ["upper_ab", "cardio_hiit_ab"],
  upper_push:       ["upper_push"],
  upper_pull:       ["upper_pull"],
  full_body:        ["bone_plyo", "full_body", "patellar_iso"],
  climb_z2:         ["cardio_z2_bike", "mobility_flow", "climb_tech"],
  climb_vol:        ["mobility_flow", "climb_tech"],
  climb_peak:       ["mobility_flow", "climb_peak", "tendon_ecc"],
  cardio_z2:        ["cardio_z2_bike", "mobility_flow"],
  cardio_hiit:      ["cardio_hiit_ab"],
  pilates_mobility: ["pilates_core"],
  tendon_active:    ["pogo_hops", "hang_40"],
  rest:             ["nsdr_rest"]
};

function getSlotModules(slot) {
  if (!slot) return [];
  if (Array.isArray(slot.modules)) return slot.modules.filter(m => TRAINING_MODULES[m]);
  if (slot.module && LEGACY_MODULE_EXPAND[slot.module]) return [...LEGACY_MODULE_EXPAND[slot.module]];
  if (slot.module && TRAINING_MODULES[slot.module]) return [slot.module];
  return [];
}

function normalizeBlueprint(bp) {
  if (!Array.isArray(bp) || bp.length !== 7) return cloneBlueprint("hybrid_gold");
  return bp.map(slot => ({
    modules: getSlotModules(slot),
    recovery: Array.isArray(slot.recovery) ? [...slot.recovery] : []
  }));
}

function summarizeDayModules(mods) {
  if (!mods || !mods.length) return { title: "被动休息日", tag: "REST", isRest: true, hasStrength: false, hasTendon: false, hasClimbPeak: false, estDur: 20, estRpe: 2.0 };
  const objs = mods.map(k => TRAINING_MODULES[k]).filter(Boolean);
  const title = objs.map(o => o.short.replace(/^[^\s]+\s/, "")).join(" + ");
  const hasStrength = objs.some(o => o.strength);
  const hasTendon = objs.some(o => o.tendon);
  const hasClimbPeak = objs.some(o => o.climbPeak);
  const hasClimb = objs.some(o => o.climb);
  const hasHiit = objs.some(o => o.hiit);
  const hasZ2 = objs.some(o => o.z2);
  const isRest = objs.every(o => o.rest);
  let tag = "HYBRID";
  if (isRest) tag = hasTendon ? "TENDON" : (mods.includes("pilates_core") ? "RECOVERY" : "REST");
  else if (hasStrength && (hasHiit || hasClimb)) tag = "HIGH COMBO";
  else if (hasStrength) tag = "HIGH CNS";
  else if (hasClimbPeak) tag = "PEAK CLIMB";
  else if (hasClimb) tag = "CLIMB VOL";
  else if (hasHiit) tag = "Z4/Z5 HIIT";
  else if (hasZ2) tag = "ZONE 2";
  const estDur = Math.min(135, objs.reduce((s, o) => s + o.dur, 0));
  const estRpe = Math.round((Math.max(...objs.map(o => o.rpe))) * 10) / 10;
  return { title, tag, isRest, hasStrength, hasTendon, hasClimbPeak, hasClimb, hasHiit, hasZ2, estDur, estRpe };
}

// Selectable Recovery Modalities
const RECOVERY_MODALITIES = [
  { id: "sauna",           label: "🔥 远红外桑拿",  cold: false, desc: "热休克蛋白+微循环，不钝化增肌",          desc_en: "Heat-shock proteins & microcirculation; preserves hypertrophy" },
  { id: "bemer",           label: "🩸 BEMER",       cold: false, desc: "血管微循环灌注",                        desc_en: "Microvascular vasomotion & tissue perfusion" },
  { id: "air_relax",       label: "🦵 Air Relax",   cold: false, desc: "气压靴静脉回流排酸",                     desc_en: "Pneumatic venous return & lower-body flush" },
  { id: "cryo",            label: "🧊 Cryo冷疗",    cold: true,  desc: "全身深度消炎，避开力量后4-6h",           desc_en: "Systemic inflammation drop; avoid 4–6h post-lifting" },
  { id: "float",           label: "🌊 镁盐漂浮舱",  cold: false, desc: "中枢神经降噪+透皮补镁",                  desc_en: "CNS down-regulation & Epsom magnesium soak" },
  { id: "ice_bath",        label: "❄️ 10°C冰浴",    cold: true,  desc: "急性血管收缩，避开力量后4-6h",           desc_en: "Acute cold plunge; avoid 4–6h post-strength/tendon" },
  { id: "compex",          label: "⚡ Compex SP4",  cold: false, desc: "主动恢复/毛细血管化电刺激",               desc_en: "Active recovery & capillarization NMES" },
  { id: "nsdr",            label: "🧘 NSDR",        cold: false, desc: "20分钟非睡眠深度休息拉HRV",              desc_en: "20m Non-Sleep Deep Rest to elevate next-day HRV" },
  { id: "compression_2xu", label: "🧦 2XU恢复裤",   cold: false, desc: "静态梯度压缩促回流",                     desc_en: "Static graduated compression garment" },
  { id: "foam_roll",       label: "🌀 筋膜放松",    cold: false, desc: "泡沫轴与温和拉伸",                       desc_en: "Myofascial release & gentle mobility" }
];

// Recommended 7-Day Composable Blueprint Templates (built from pure atomic blocks!)
const BLUEPRINT_PRESETS = {
  hybrid_gold: {
    name: "🌟 黄金混合双轨 (推荐)",
    days: [
      { modules: ["bone_plyo", "lower_ab", "atg_lower", "patellar_iso"], recovery: ["sauna", "bemer", "air_relax"] },
      { modules: ["cardio_z2_bike", "mobility_flow", "climb_tech"],      recovery: ["foam_roll", "compression_2xu"] },
      { modules: ["pilates_core"],                                       recovery: ["cryo", "float"] },
      { modules: ["bone_upper", "upper_ab", "cardio_hiit_ab"],           recovery: ["compex"] },
      { modules: ["nsdr_rest"],                                          recovery: ["nsdr"] },
      { modules: ["mobility_flow", "climb_peak", "tendon_ecc"],          recovery: ["compex", "foam_roll"] },
      { modules: ["pogo_hops", "hang_40"],                               recovery: ["compression_2xu", "nsdr"] }
    ]
  },
  hypertrophy_split: {
    name: "🦍 推拉腿增肌 + 双攀岩",
    days: [
      { modules: ["bone_plyo", "lower_ab", "atg_lower", "patellar_iso"], recovery: ["sauna", "bemer", "air_relax"] },
      { modules: ["bone_upper", "upper_push", "cardio_z4"],              recovery: ["foam_roll"] },
      { modules: ["pilates_core"],                                       recovery: ["cryo", "float"] },
      { modules: ["upper_pull"],                                         recovery: ["compex"] },
      { modules: ["cardio_z2_bike", "mobility_flow"],                    recovery: ["nsdr", "compression_2xu"] },
      { modules: ["mobility_flow", "climb_peak", "tendon_ecc"],          recovery: ["compex"] },
      { modules: ["pogo_hops", "hang_40"],                               recovery: ["nsdr"] }
    ]
  },
  climbing_3x: {
    name: "🧗 攀岩3练 + 推腿VBT维持",
    days: [
      { modules: ["mobility_flow", "climb_tech", "tendon_ecc"],          recovery: ["compex", "foam_roll"] },
      { modules: ["bone_plyo", "lower_ab", "patellar_iso"],              recovery: ["sauna", "bemer", "air_relax"] },
      { modules: ["pilates_core"],                                       recovery: ["cryo", "float"] },
      { modules: ["cardio_z2_bike", "climb_tech"],                       recovery: ["foam_roll"] },
      { modules: ["bone_upper", "upper_push"],                           recovery: ["air_relax", "compression_2xu"] },
      { modules: ["mobility_flow", "climb_peak"],                        recovery: ["compex"] },
      { modules: ["pogo_hops", "hang_40"],                               recovery: ["nsdr"] }
    ]
  },
  busy_4day: {
    name: "⚡ 4练高效版 (夜班/忙碌)",
    days: [
      { modules: ["bone_plyo", "full_body", "patellar_iso"],             recovery: ["sauna", "bemer", "air_relax"] },
      { modules: ["nsdr_rest"],                                          recovery: ["nsdr"] },
      { modules: ["pilates_core"],                                       recovery: ["cryo", "float"] },
      { modules: ["bone_upper", "full_body", "cardio_hiit_ab"],          recovery: ["compex"] },
      { modules: ["nsdr_rest"],                                          recovery: ["nsdr"] },
      { modules: ["mobility_flow", "climb_peak", "tendon_ecc"],          recovery: ["compex"] },
      { modules: ["pogo_hops", "hang_40"],                               recovery: ["compression_2xu"] }
    ]
  }
};


const MOD_SHORT_EN = {
  lower_ab: "🏋️ Lower A/B", lower_squat: "🏋️ Lower Squat", lower_hinge: "🏋️ Lower Hinge",
  upper_ab: "🦍 Upper Push/Pull", upper_push: "💥 Upper Push", upper_pull: "🪝 Upper Pull",
  full_body: "⚡ Full-Body VBT", climb_tech: "🧗 Climb Volume/Tech", climb_peak: "🏔️ Limit Projecting",
  hang_max: "🪵 Max Hangboard", hang_40: "🩹 40% Density Hang",
  cardio_z2_bike: "🚴 Zone 2 Bike", cardio_z2_run: "🏃 Zone 2 Run", cardio_z4: "🚣 Zone 4 C2",
  cardio_z5: "🔥 Zone 5 VO2max", cardio_hiit_ab: "🚣🔥 C2 Z4/Z5 A/B",
  atg_lower: "🦵 ATG Lower", patellar_iso: "🛡️ Patellar 65° Iso", tendon_ecc: "🩹 Achilles/Wrist Ecc",
  bone_plyo: "🦴 Lower Bone/PAP", bone_upper: "🦴 Upper Bone/PAP", pogo_hops: "⚡ Pogo Hops",
  mobility_flow: "🦎 Pre-Climb Mobility", pilates_core: "🧘 Pilates & Balance", nsdr_rest: "🛌 NSDR Rest"
};
const REC_MOD_EN = {
  sauna: "🔥 Sauna", bemer: "🩸 BEMER", air_relax: "🦵 Air Relax", cryo: "🧊 Cryo",
  float: "🌊 Float Tank", ice_bath: "❄️ Ice Bath", compex: "⚡ Compex SP4",
  nsdr: "🧘 NSDR", compression_2xu: "🧦 2XU Recovery", foam_roll: "🌀 Foam Roll"
};
const BP_PRESET_EN = {
  hybrid_gold: "🌟 Hybrid Gold Dual-Track (Rec.)",
  hypertrophy_split: "🦍 PPL Hypertrophy + 2x Climb",
  climbing_3x: "🧗 3x Climb + Push/Legs VBT",
  busy_4day: "⚡ 4-Day Efficient (Busy)"
};
const MUSCLE_LM_EN = {
  chest: "Chest", back: "Back / Pull (+Climb)", shoulder: "Shoulders & Cuff",
  quads: "Quads", post: "Hams & Glutes", grip: "Fingers & Forearms", core: "Core & Anti-Rot"
};
const REC_TISSUE_EN = {
  cns:    { label: "🧠 CNS Neural",       short: "CNS",    desc: "Central motor recruitment & HRV; recovers in 36–48h" },
  back:   { label: "💪 Back / Pull",      short: "Back",   desc: "Lats/rhomboids/brachioradialis; 24h DOMS trough, 48h recovery" },
  pulley: { label: "🤏 Pulleys / Tendon", short: "Pulley", desc: "A2/A4 pulleys & FDP tendons (Magnusson biphasic collagen: 48–72h)" },
  lower:  { label: "🦵 Lower & Spine",    short: "Lower",  desc: "Quads/posterior chain/spinal erectors; 48–60h post heavy lift" },
  push:   { label: "💥 Upper Push",       short: "Push",   desc: "Pecs/delts/triceps; 48h full recovery" },
  glyco:  { label: "⚡ Glycogen / Met.",  short: "Glyco",  desc: "Muscle glycogen & AMPK/mTOR balance; 24–36h refill" }
};
const DOMAIN_EN_META = {
  vbt:         { name: "📡 VBT Strength",      mv: "MV(1): 2×3 @ 82% neural maintenance", peak: "MRV(10): 4×2-4 @ 88-92% + explosive pull/push, strict 10-15% VL" },
  hypertrophy: { name: "🦍 Hypertrophy",       mv: "MV(1): Chest 5 / Back 4 / Delts 4 sets", peak: "MRV(10): Chest 14-16 / Delts 13-15 sets + upper micro-dosing" },
  climbing:    { name: "🧗 Climbing & Fingers",mv: "MV(1): 1x tech session + 40% density hang", peak: "MRV(10): Volume + Limit Projecting + max hangboard protocol" },
  atg:         { name: "🦵 ATG Full-ROM",      mv: "MV(1): Reverse sled + lizard rotation", peak: "MRV(10): Slant split squat + tibialis + Trap-3 + ext. rot + pancake" },
  tendon:      { name: "🛡️ Tendon & Pulleys",  mv: "MV(1): 2x patellar iso + 40% hang", peak: "MRV(10): 3x patellar iso + 4.5s calf ecc + wrist flex/ext" },
  bone:        { name: "🦴 Upper/Lower Bone",  mv: "MV(1): Pogo hops + medball slam 2 sets", peak: "MRV(10): Lower 30cm drop jumps + Upper medball pass/incline plyo PAP" },
  cardio:      { name: "❤️ Cardio Z2/4/5",     mv: "MV(1): 35m Zone 2 bike base", peak: "MRV(10): 60m Z2 + alternating C2 Z4/Z5 intervals" }
};
function modShort(mk) {
  const cg = ClimbGradeEngine.get();
  if (mk === "climb_peak") return isEn() ? `🏔️ Limit ${cg.project.font}(${cg.project.v})` : `🏔️ 巅峰抱石${cg.project.font}`;
  return isEn() ? (MOD_SHORT_EN[mk] || TRAINING_MODULES[mk]?.short || mk) : (TRAINING_MODULES[mk]?.short || mk);
}
function recLabel(id) {
  if (isEn()) return REC_MOD_EN[id] || id;
  return RECOVERY_MODALITIES.find(r => r.id === id)?.label || id;
}
function tissueLabel(tObj) { return isEn() ? (REC_TISSUE_EN[tObj.key]?.label || tObj.label) : tObj.label; }
function tissueShort(tObj) { return isEn() ? (REC_TISSUE_EN[tObj.key]?.short || tObj.short) : tObj.short; }
function tissueDesc(tObj) { return isEn() ? (REC_TISSUE_EN[tObj.key]?.desc || tObj.desc) : tObj.desc; }
function lmLabel(ml) { return isEn() ? (MUSCLE_LM_EN[ml.key] || ml.label) : ml.label; }

const EQUIV_GROUP_LABELS_EN = {
  quad_squat_bilateral: "Bilateral Squat / Leg Press (Quad-Dom)",
  quad_unilateral: "Unilateral Split Squat / Lunge / Step-Up",
  quad_extension_iso: "Quad Isolation / Patellar Isometric",
  hip_hinge_heavy: "Heavy Axial Pull / Deadlift",
  hip_hinge_rdl: "Hip Hinge / RDL / Good Morning / Swing",
  hamstring_knee_flex: "Knee-Flexion Hamstrings (Curl / Nordic / GHR)",
  glute_thrust_bridge: "Hip Thrust / Glute Bridge",
  chest_press_flat: "Flat Horizontal Chest Press",
  chest_press_incline: "Incline Press (Upper Chest)",
  chest_press_dip: "Parallel Dips / Decline Press",
  chest_fly_adduction: "Horizontal Adduction / Cable Fly",
  shoulder_press_vertical: "Vertical Overhead Press (OHP)",
  shoulder_lateral: "Lateral Delt Raise",
  shoulder_rear_rotator: "Rear Delts / Rotator Cuff / Lower Traps",
  back_vertical_pull: "Vertical Pull-Up / Lat Pulldown",
  back_horizontal_row: "Horizontal Row (Lats / Mid-Back)",
  back_pullover_lat: "Straight-Arm Pulldown / Pullover",
  biceps_elbow_flex: "Elbow Flexion (Biceps / Brachioradialis)",
  triceps_elbow_ext: "Elbow Extension (Triceps Isolation)",
  forearm_wrist_grip: "Forearm Wrist Flex/Ext / Pronation / Grip",
  calf_plantar_flex: "Calf Raise / Achilles Plantarflexion",
  tibialis_dorsi: "Tibialis Anterior Dorsiflexion",
  hip_adductor_abductor: "Hip Adductor / Abductor Stability",
  core_anti_rot_carry: "Core Anti-Rotation / Anti-Lateral / Carries",
  core_flexion_hang: "Hanging Leg Raise / Core Flexion",
  plyo_bone_impact: "Lower Osteogenic Drop Jump / Plyometrics",
  plyo_upper_bone: "Upper Osteogenic Impact / PAP (Medball / Box Plyo)",
  mobility_hip_spine: "Hip, Thoracic & Ankle Mobility",
  cardio_steady_z2: "Zone 2 Aerobic Base",
  cardio_hiit_z45: "Zone 4/5 High-Intensity Intervals",
  climbing_finger_board: "Hangboard & Finger Isometrics",
  climbing_wall_boulder: "Bouldering Wall Specific",
  recovery_modality: "Recovery & Autonomic Modalities"
};
function equivLabel(groupKey, fallbackPat) {
  if (isEn()) return EQUIV_GROUP_LABELS_EN[groupKey] || patLabel(fallbackPat || groupKey);
  return EQUIV_GROUP_LABELS[groupKey] || fallbackPat || groupKey;
}

const PHASE_EN = {
  "减载超量恢复 (Deload)": "Deload & Supercompensation",
  "适应积累 (Intro)": "Intro / Adaptation",
  "容量爬坡 (Accumulation)": "Accumulation",
  "强度强化 (Intensification)": "Intensification",
  "峰值过载 (Peak Overreach)": "Peak Overreach"
};
function phaseLabel(zhPhase) {
  if (!isEn() || !zhPhase) return zhPhase || "";
  if (PHASE_EN[zhPhase]) return PHASE_EN[zhPhase];
  return DOM_I18N.toEn(zhPhase);
}

function dayTitleLbl(d) {
  if (!d) return "";
  if (!isEn()) return d.title || "";
  if (d.dis_kind) return DOM_I18N.toEn(d.title || "");
  const mods = getSlotModules(d);
  if (mods.length) {
    return mods.map(mk => modShort(mk).replace(/^[^\s]+\s/, "")).join(" + ");
  }
  return DOM_I18N.toEn(d.title || "Passive Rest Day");
}

function dayRecoveryLbl(d) {
  if (!d) return "";
  if (!isEn()) return d.recovery || "基础拉伸与营养补充";
  if (Array.isArray(d.recovery_ids) && d.recovery_ids.length) {
    return d.recovery_ids.map(id => recLabel(id)).join(" + ");
  }
  return DOM_I18N.toEn(d.recovery || "Basic Mobility & Nutrition");
}

const CORE_EX_EN = {"bb_back_squat":{"rx":"3 sets × 3–5 reps | Rest 3min","vbt":"MV 0.30–0.50 m/s | Stop at >15–20% VL","sci":"King of axial mechanical tension. Monitoring Mean Velocity (MV) with Enode Pro maximizes myofibrillar recruitment while cutting junk volume, preventing excessive lower-body hypertrophy from hurting climbing power-to-weight ratio.","cues":["Use SBD belt & knee sleeves on heavy sets (>85% 1RM) to brace intra-abdominal pressure","Track 120kg × 1 warmup MV as your daily neural readiness gate","Tripod foot pressure; initiate hips & knees together and descend below parallel","Drive concentrically with maximal intent to ensure accurate VBT readings"],"pit":["Butt wink (lumbar flexion) at the bottom causing disc shear","Ignoring velocity-loss cutoffs and grinding to failure, draining CNS for climbing within 48h"]},"bb_front_squat":{"rx":"3 sets × 6–8 reps | Rest 2–3min","vbt":"MV 0.45–0.65 m/s | 3s controlled eccentric","sci":"Anterior bar placement enforces an upright torso and slashes lumbar shear, making it the ideal quad and anti-flexion core accessory following deadlift sessions.","cues":["Rest the bar solidly on the front delt shelf; keep elbows driven high throughout","Descend with a vertical torso, allowing knees to track naturally past toes","Drive the upper back up into the bar on ascent to prevent forward collapse"],"pit":["Dropping elbows, causing the bar to roll forward and overload the lower back","Forcing stiff wrists under the bar (use 2-finger grip, cross-arm, or strap rack)"]},"bb_conv_deadlift":{"rx":"3 sets × 3–5 reps | Rest 3–4min","vbt":"MV 0.30–0.50 m/s | Stop at >15–20% VL","sci":"Builds maximal posterior-chain stiffness and force. For climbers, pulling >1.8×BW raw induces severe FDP finger-flexor fatigue; mandatory lifting straps decouple finger fatigue from heavy posterior-chain loading.","cues":["Mandatory lifting straps on all working and back-off sets","Brace hard with SBD belt and pull the slack out of the bar before initiating lift-off","Keep the bar dragging vertically along shins and thighs","Come to a dead stop and reset each rep—no touch-and-go bouncing"],"pit":["Pulling raw and frying finger flexors ahead of weekend limit bouldering","Rounding the lumbar spine under maximal load"]},"bb_rdl":{"rx":"3 sets × 8–10 reps | Rest 2min","vbt":"3s eccentric | Soft lockout (no hyperextension)","sci":"High mechanical tension at long muscle lengths stimulates proximal hamstring tendon remodeling and hypertrophy, directly reinforcing heel-hook pulling stiffness on the wall.","cues":["Lock a slight knee bend and hinge purely by pushing hips straight back","Stop lowering as soon as hip travel stops (mid-shin) at peak hamstring stretch","Wear straps to focus 100% on glutes and hamstrings rather than grip"],"pit":["Rounding the back just to touch plates to the floor","Bending knees progressively and turning the hinge into a half-squat"]},"bb_pause_bench":{"rx":"3 sets × 5–6 reps | Rest 3min","vbt":"MV 0.30–0.50 m/s | 1s chest pause","sci":"A full 1-second bottom pause eliminates stretch-reflex bounce, forcing pure concentric recruitment from the stretched position while reducing anterior shoulder capsule impact.","cues":["Retract and depress scapulae into the bench; establish firm leg drive","Lower under control to the lower chest, pause motionless for 1 full second, then press explosively","Maintain a 45°–60° upper-arm angle relative to the torso"],"pit":["Bouncing the bar off the chest","Flaring elbows to 90° and causing subacromial shoulder impingement"]},"bb_incline_bench":{"rx":"3 sets × 6–8 reps | Rest 2–3min","vbt":"MV 0.40–0.60 m/s | 3s eccentric","sci":"A 30° bench angle maximizes clavicular upper-chest recruitment without letting anterior delts take over, delivering high upper-torso aesthetic and pushing value.","cues":["Set bench incline to 30° rather than 45°","Lower to 3–5cm below the clavicle with a brief controlled touch","Keep chest proud and glutes glued to the seat"],"pit":["Setting bench too steep and turning it into an overhead press","Protracting and shrugging shoulders at lockout"]},"bb_ohp":{"rx":"3–4 sets × 6–8 reps | Rest 3min","vbt":"MV 0.30–0.50 m/s | Stop at >20% VL","sci":"Builds vertical pushing strength to balance climbing's heavy vertical pulling, reinforcing upward scapular rotation and core anti-extension to prevent climber's shoulder.","cues":["Grip just outside shoulder width; keep forearms vertical from the side view","Squeeze glutes and abs hard; push head slightly forward through the window past the forehead","Lock out fully with active upward scapular elevation at the top"],"pit":["Hyperextending the lower back into a standing incline press","Letting wrists bend sharply backward under the bar"]},"bb_push_press":{"rx":"3 sets × 3–5 reps | Rest 3min","vbt":"PV > 1.2 m/s | Stop at >15% VL","sci":"Uses an explosive shallow leg dip to overload overhead pressing, training full-body Rate of Force Development (RFD) and heavy eccentric control.","cues":["Perform a crisp vertical 10–15cm dip with knees slightly out and torso completely upright","Triple-extend hips, knees, and ankles explosively to launch the bar, then punch through to lockout"],"pit":["Leaning torso forward during the dip, sending the bar forward","Re-bending knees to catch the bar (turning it into a push jerk)"]},"bb_landmine_row":{"rx":"3 sets × 8–10 reps | Rest 90s","vbt":"1–2s peak pause | 3s eccentric","sci":"The arc path closely matches lat fiber orientation with minimal lumbar shear compared to bent-over barbell rows; unilateral variations add climbing-specific anti-rotation core work.","cues":["Hinge to ~45° with a neutral spine and row the elbow in an arc toward your hip","Allow full scapular protraction at the bottom and squeeze mid-back for 1s at the top"],"pit":["Heaving the bar up with excessive lower-back momentum","Shrugging up so upper traps dominate the pull"]},"bb_hip_thrust":{"rx":"3 sets × 8–10 reps | Rest 2min","vbt":"2s peak lockout hold","sci":"Peaks mechanical tension at end-range hip extension, directly strengthening hip-to-wall drive on steep overhangs with zero axial spinal compression.","cues":["Rest lower shoulder blades on bench edge; keep chin tucked and eyes forward","At lockout, shins stay vertical with a slight posterior pelvic tilt and hard glute squeeze"],"pit":["Hyperextending the lumbar spine to fake full hip lockout","Placing feet too close so quads take over"]},"bb_seated_good_morning":{"rx":"3 sets × 8–10 reps | Rest 90s","vbt":"Slow full ROM | 2s bottom pause","sci":"Signature ATG spine and hip resilience drill: strengthens the lower back in a safe straddled seated position while unlocking wide hip mobility for frog-legs and high steps.","cues":["Plant feet wide and solid; maintain a tall chest and neutral spine","Fold slowly from the hips bringing belly toward the bench with zero lumbar rounding"],"pit":["Going too heavy and rounding the lower back at the bottom"]},"bb_zercher_squat":{"rx":"3 sets × 5–6 reps | Rest 3min","sci":"Cradling the bar in the elbow crooks brutally strengthens upper-back anti-collapse and anterior core tension, mirroring whole-body climbing stiffness.","cues":["Pad the bar in elbow creases with hands clasped tight against the chest","Squat deep with elbows tracking inside thighs and drive chest tall on ascent"],"pit":["Shifting weight too far back onto heels","Letting upper back collapse into heavy thoracic rounding"]},"db_incline_press":{"rx":"3–4 sets × 8–10 reps | Rest 2min","vbt":"3s eccentric | Deep bottom stretch","sci":"Free dumbbell path unlocks deeper bottom stretch (stretch-mediated hypertrophy) than a barbell while correcting left-right pec asymmetries.","cues":["Set bench to 30°; tuck elbows ~30°–45° to achieve a deep controlled pec stretch","Press smoothly in a slight arc without clanking dumbbells at the top"],"pit":["Dropping elbows too deep into anterior shoulder pain","Bouncing out of the stretched bottom position"]},"db_flat_press":{"rx":"4 sets × 8–10 reps | Rest 2min","vbt":"3s eccentric | 1s bottom pause","sci":"Week-B primary chest hypertrophy lift following OHP, combining high mechanical tension with shoulder-friendly wrist/elbow freedom.","cues":["Pin shoulder blades to the bench; lower dumbbells at 45° to a full pec stretch","Think of driving upper arms inward across the chest during ascent"],"pit":["Losing scapular retraction and rolling shoulders forward at the top"]},"db_single_arm_press":{"rx":"3 sets × 8–10/side | Rest 90s","vbt":"3s controlled eccentric","sci":"Unilateral overhead loading forces intense contralateral oblique bracing while fixing left-right shoulder mobility and strength imbalances common in climbers.","cues":["Sit upright (no/low backrest), counterbalance with free arm, and lock torso vertical","Press smoothly in the scapular plane (~30° forward of lateral)"],"pit":["Using excessive weight and leaning sideways to cheat the lift"]},"db_lateral_raise":{"rx":"4 sets × 12–15 reps | Rest 60s","vbt":"1s peak pause | Zero momentum","sci":"Most direct builder of upper-body width with minimal CNS fatigue—ideal for Monday lower-day upper micro-dosing to hit 2×/wk delt frequency.","cues":["Lean slightly forward (~10°) and sweep weights outward along the scapular plane","Raise to shoulder height only, keeping elbows slightly higher than wrists"],"pit":["Swinging torso for momentum","Shrugging upper traps instead of abducting with medial delts"]},"db_one_arm_row":{"rx":"3 sets × 8–10/side | Rest 90s","vbt":"Deep bottom stretch | 3s eccentric","sci":"Allows slight thoracic reach and full scapular protraction at the bottom for superior lat stretch-mediated hypertrophy; use a single strap if forearms are fatigued.","cues":["Brace 3-point on a bench and sweep the dumbbell back in an arc toward your hip pocket","Pause 1s at peak contraction, then lower to a full lat stretch"],"pit":["Pulling straight up to the chest (overloading biceps & upper traps)","Twisting the torso violently to heave the weight"]},"db_bulgarian_split":{"rx":"3 sets × 8–10/side | Rest 90s","vbt":"3s eccentric | Zero bounce","sci":"Premier unilateral leg builder with minimal spinal load, creating high quad/glute stimulus that directly carries over to pistol high-steps on boulders.","cues":["Rest rear laces lightly on the bench; load 85%+ weight onto the front tripod foot","Slight forward lean biases glutes; upright torso biases quads","Lower until rear knee kisses a pad, then drive smoothly up"],"pit":["Pushing too hard off the rear foot","Letting front knee cave inward (valgus)"]},"db_bstance_rdl":{"rx":"3 sets × 8–10/side | Rest 90s","vbt":"3s eccentric | Glute lockout","sci":"More stable than a full single-leg RDL yet isolates one leg cleanly, enabling heavier loading to fix pelvic rotation and unilateral heel-hook deficits.","cues":["Place rear kickstand toes beside the front heel for 10% balance only","Keep 90% weight on the lead leg and hinge hips back to peak hamstring tension"],"pit":["Shifting weight backward onto the kickstand leg","Opening the pelvis sideways away from the working leg"]},"db_farmers_walk":{"rx":"3 sets × 35s | Rest 90s","vbt":"Walk 30–40s / 25–30m","sci":"Builds whole-body tension transfer, packed-shoulder stability, and anti-lateral core strength. Keep on Week-A Squat day only (avoid pre-climbing or Deadlift days) to protect forearms.","cues":["Stand tall and actively pack shoulder blades down and back—never shrug or slump","Take brisk, short, controlled steps with completely level shoulders"],"pit":["Placing on Deadlift day or the day before limit bouldering and frying forearms","Going too heavy and letting shoulders roll forward"]},"db_atg_split_squat":{"rx":"3 sets × 6–8/side | Rest 90s","vbt":"Slow full ROM | 2s bottom pause","sci":"Cornerstone ATG drill: forces full knee flexion (hamstring covering calf) while deeply stretching the rear hip flexor, rebuilding bulletproof knee-over-toe structural resilience.","cues":["Elevate front heel on a slant board/plate as needed; progress to flat ground","Drive front knee far past toes until hamstring completely covers the calf","Keep rear knee locked as straight as possible to open the hip flexor"],"pit":["Letting the front heel peel off the surface (use heel elevation instead)","Cutting depth short before achieving full knee flexion"]},"db_pullover":{"rx":"3 sets × 10–12 reps | Rest 90s","vbt":"Slow deep-inhale stretch | 2s bottom pause","sci":"Safely loads lats and pecs at peak overhead length while unlocking overhead mobility and ribcage expansion needed for long reach moves.","cues":["Keep elbows slightly bent at a fixed angle; lower slowly behind head to max pain-free stretch","Inhale to expand the ribcage at the bottom; exhale and pull back over chest with lats"],"pit":["Over-arching the lower back to fake overhead shoulder range"]},"db_trap3_raise":{"rx":"3 sets × 10–12/side | Rest 60s","vbt":"2s peak hold | 3s eccentric","sci":"Climbers commonly develop anterior scapular tilt and upper-trap dominance; Trap-3 raises target weak lower traps to stabilize shoulders on overhead deadpoints.","cues":["Lie chest-down on a 45° incline bench and raise straight arm along a 45° Y-angle","Keep thumb pointing up and actively pull the shoulder blade down and back"],"pit":["Using excessive weight, leading to shrugging or swinging"]},"db_ext_rotation":{"rx":"3 sets × 10–12/side | Rest 60s","vbt":"4s eccentric | Zero momentum","sci":"Heavy benching and climbing are overwhelmingly internal-rotation dominant; 4s slow eccentric external rotation restores rotator cuff balance and prevents anterior shoulder pain.","cues":["Sit with one foot up on the bench, brace elbow solidly inside knee with upper arm horizontal","Lower slowly over 4 seconds into full internal rotation, then smoothly rotate back upright"],"pit":["Letting elbow drift off the knee or bending the wrist to compensate"]},"db_wrist_eccentric_flex":{"rx":"3 sets × 10–12/side | Rest 60s","vbt":"4s eccentric lower | Assist lift with free hand","sci":"Rehabs and prevents climber's golfer's elbow (medial epicondylitis). Heavy pure-eccentric loading aligns tendon collagen without piling on concentric pump fatigue.","cues":["Rest forearm flat on a bench/thigh palm-up with wrist hanging over the edge","Lower over 4 slow seconds toward fingertips, then assist back up with your other hand"],"pit":["Bouncing rapidly up and down as a generic forearm pump drill"]},"db_wrist_eccentric_ext":{"rx":"3 sets × 12–15/side | Rest 60s","vbt":"4s eccentric lower","sci":"Balances chronic flexor dominance from climbing and builds dorsal wrist stiffness for open-hand slopers and hard mantles.","cues":["Rest forearm flat palm-down with wrist free off the edge","Lift to peak wrist extension with your free hand, then control a 4-second eccentric lower"],"pit":["Lifting the forearm off the support surface"]},"db_pronation_supination":{"lf":"2–5kg Offset Dumbbell / Hammer","rx":"3 sets × 12/dir | Rest 45s","vbt":"Slow controlled full rotation","sci":"Targets rotational shear around the elbow encountered on hard sidepulls and underclings—filling a gap regular wrist curls miss.","cues":["Hold an offset-loaded dumbbell or hammer with elbow locked at 90° on your thigh","Rotate slowly 90° inward (pause 1s), then slowly 90° outward"],"pit":["Rotating too fast with momentum"]},"db_hammer_curl":{"rx":"3 sets × 10–12 reps | Rest 75s","vbt":"3s eccentric | 1s peak pause","sci":"Builds brachioradialis and brachialis thickness critical for climbing lock-offs while being far gentler on elbows and wrists than supinated barbell curls.","cues":["Keep thumbs pointing up and elbows pinned slightly in front of the torso","Curl smoothly, pause 1s at the top, and control a 3s eccentric"],"pit":["Shrugging or swinging the lower back to initiate reps"]},"db_goblet_squat":{"rx":"3 sets × 10–12 reps | Rest 90s","vbt":"2s bottom pause","sci":"Ideal lower-body movement primer or deload main-lift substitute; anterior counterweight cues an upright torso and opens the hips.","cues":["Cup the dumbbell vertically against your chest; gently press knees out with elbows at the bottom"],"pit":["Holding the dumbbell far from the chest and fatiguing the upper back"]},"kb_swing":{"rx":"4 sets × 15 reps | Rest 60s","vbt":"Explosive hip-hinge snap","sci":"Trains explosive hip-extension power with minimal eccentric muscle damage—great for dynamic warmups or metabolic finishers.","cues":["Not a squat! Hinge hips back until forearms contact inner thighs, then snap glutes and abs to float the bell to chest height"],"pit":["Front-raising with shoulders or squatting up and down"]},"cb_low_high_fly":{"lf":"RPE 8–9 Constant Tension","rx":"4 sets × 12–15 reps | Rest 75s","vbt":"2s peak squeeze | 3s eccentric","sci":"Cables maintain constant tension through peak horizontal adduction, fixing the top-end dead zone of dumbbell flyes and sculpting the upper chest.","cues":["Set pulleys to lowest notch, keep soft locked elbows, and sweep upward toward collarbone level","Bring hands together and squeeze upper pecs hard for 1–2s"],"pit":["Bending elbows into a bicep curl","Going too heavy and rounding shoulders forward"]},"cb_high_low_fly":{"rx":"3 sets × 12–15 reps | Rest 75s","vbt":"2s peak squeeze | 3s eccentric","sci":"Drives maximal pec metabolic stress with zero shoulder-joint grind, ideal after heavy barbell pressing.","cues":["Take a staggered stance with slight forward lean, depress shoulders, and arc hands together in front of the navel"],"pit":["Shrugging shoulders and pressing downward with triceps"]},"cb_half_kneel_pulldown":{"rx":"3 sets × 10–12/side | Rest 75s","vbt":"2s bottom pause | Full overhead stretch","sci":"Unilateral cable track follows natural scapular glide with zero shoulder impingement while half-kneeling engages hip and anti-lateral core stability like single-arm lock-offs.","cues":["Kneel on the same-side knee; allow full upward lat stretch at the top","Drive elbow tight along the ribs toward your hip pocket, rotating into a neutral grip"],"pit":["Leaning far back or sideways to pull the stack"]},"cb_face_pull":{"lf":"Light Load · Strict External Rotation","rx":"3 sets × 15–20 reps | Rest 60s","vbt":"2s peak external-rotation pause","sci":"Essential shoulder-saver for climbers and heavy benchers: counters chronic internal rotation and opens subacromial space to protect rotator cuff tendons.","cues":["Set pulley at eye level, thumbs pointing back, and pull rope apart toward your forehead/ears","Finish with wrists further back than elbows (double-biceps pose) to ensure true external rotation"],"pit":["Pulling to the chest with elbows higher than wrists (internal-rotation row)"]},"cb_lateral_raise":{"rx":"3–4 sets × 12–15/side | Rest 60s","vbt":"3s eccentric | Constant bottom tension","sci":"Setting the pulley at wrist height peaks resistance at the fully stretched bottom position, offering stronger early-range hypertrophy than dumbbells.","cues":["Set pulley at wrist/mid-thigh height, run cable in front or behind body, and sweep smoothly to shoulder level"],"pit":["Using torso lean and momentum to swing the handle up"]},"cb_triceps_pushdown":{"rx":"3 sets × 12–15 reps | Rest 60s","vbt":"1s lockout squeeze","sci":"Low-CNS triceps pump work suited to Monday micro-dosing or upper finishers, supporting bench lockout and climbing mantles.","cues":["Pin upper arms tightly to your sides; extend elbows cleanly and split the rope apart at lockout"],"pit":["Swinging upper arms forward and pushing down with lats"]},"cb_overhead_triceps":{"rx":"3 sets × 10–12 reps | Rest 75s","vbt":"1s bottom stretch | 3s eccentric","sci":"Studies show overhead long-head stretch yields ~40% greater triceps hypertrophy than pushdowns while improving overhead thoracic/shoulder mobility.","cues":["Face away in a split stance, lock elbows near ears, lower forearms fully behind biceps, then extend forward and up"],"pit":["Flaring elbows wildly or hyperextending the lower back"]},"cb_pallof_press":{"lf":"Moderate Load · Strict Isometric","rx":"3 sets × 10/side | Rest 60s","vbt":"3s extended hold","sci":"Releasing one hand on a boulder (stopping barn-door swing) is pure anti-rotation. Pallof presses sculpt this rotational stiffness with zero spinal wear.","cues":["Stand sideways to the cable with soft knees and press the handle straight out from your sternum","Resist the lateral rotational pull rigidly for 3 full seconds before returning"],"pit":["Allowing shoulders to rotate toward the stack","Shifting weight off center"]},"cb_reverse_squat":{"rx":"3 sets × 15 reps | Rest 60s","vbt":"1s pause with knees past hip line","sci":"Premier ATG hip-flexor strengthener that translates directly to active chest-high foot placements (high steps) without grabbing your leg.","cues":["Lie supine facing a low pulley with ankle straps; pull knees actively past 90° toward your chest","Control the eccentric smoothly back to full leg extension"],"pit":["Arching lower back off the floor to yank the weight"]},"cb_wide_pulldown":{"rx":"3 sets × 10–12 reps | Rest 90s","vbt":"3s eccentric | 1s bottom pause","sci":"High-volume back accessory after weighted pull-ups: anchored hips keep lat alignment precise near failure; pair with straps to isolate the back completely.","cues":["Grip ~1.3–1.5× shoulder width, lift chest slightly, and pull bar cleanly to upper collarbone","Allow controlled upward scapular elevation on the return for a full lat stretch"],"pit":["Leaning nearly horizontal and turning it into a sloppy row"]},"mc_patellar_iso":{"lf":"70–80% MVC (Heavy 3–5RM Load)","rx":"3 sets × 45s | Rest 2min","vbt":"45s static hold × 3 sets | Rest 90–120s","tm":"Patellar Heavy Iso 45s/105s","sci":"Biomechanics show patellar tendon tension peaks at 60°–70° knee flexion. Heavy isometric holds trigger central analgesia and stimulate Type-I collagen synthesis without tendon friction.","cues":["Lock leg-extension lever at exact 60°–70° knee flexion (mid-upper range, shin angled slightly forward)","Weld hips and lower back to the pad and hold motionless against the heavy pad for 45 seconds","Breathe smoothly throughout—never hold your breath (avoid Valsalva BP spike)"],"pit":["Setting knees bent way back in deep flexion instead of 60°–70°","Using a light warmup weight below the tendon remodeling threshold"]},"mc_lying_leg_curl":{"rx":"3 sets × 10–12 reps | Rest 90s","vbt":"2s peak squeeze | 3s eccentric","sci":"Trains knee flexion in hip extension, complementing hip-hinge RDLs and bulletproofs hamstrings against cramps or strains during aggressive heel hooks.","cues":["Press pelvis firmly into the pad and curl to a 2-second peak squeeze","Keep ankles slightly dorsiflexed (toes pulled up) to reduce calf cramping"],"pit":["Lifting hips off the pad to initiate each rep"]},"mc_seated_leg_curl":{"rx":"3 sets × 10–12 reps | Rest 90s","vbt":"3s eccentric | 1s peak hold","sci":"Seated hip flexion pre-stretches the proximal hamstrings, producing superior hypertrophy compared to lying leg curls in multiple controlled trials.","cues":["Clamp the lap pad tightly above the knees and drive heels forcefully underneath the seat"],"pit":["Leaving the thigh pad loose so knees lift during contraction"]},"mc_pec_deck":{"lf":"RPE 9–10 Pump","rx":"3–4 sets × 12–15 reps | Rest 60–75s","vbt":"1s peak squeeze | 3s eccentric","sci":"Fixed stability and minimal CNS cost make this the ideal chest finisher for pushing safely close to true muscular failure (RPE 9–10).","cues":["Set seat so handles align with mid-chest; lock soft elbows and squeeze inner upper arms together"],"pit":["Letting handles drift too far back and stressing the anterior shoulder capsule"]},"mc_chest_supported_row":{"rx":"3 sets × 8–12 reps | Rest 90s","vbt":"1–2s peak pause | 3s eccentric","sci":"Completely removes lower-back and spinal stabilization fatigue, allowing heavy upper-back volume during deadlift weeks or when the lower back is taxed.","cues":["Keep sternum glued to the pad; initiate with scapular retraction before bending elbows"],"pit":["Peeling chest off the pad to heave heavy weight"]},"mc_hack_squat":{"rx":"3 sets × 8–10 reps | Rest 2–3min","vbt":"3s eccentric | Full ROM","sci":"Ideal free-weight squat accessory substitute when pushing quad hypertrophy while sparing lower-back fatigue and central nervous system strain.","cues":["Place feet narrow-to-moderate low on the sled; keep lower back flat into the pad into full knee flexion"],"pit":["Letting tailbone curl off the pad at the bottom"]},"mc_seated_calf_raise":{"rx":"3 sets × 12–15 reps | Rest 60s","vbt":"2s bottom stretch | 3s eccentric","sci":"Bent-knee position disengages gastrocnemius to isolate the soleus—60% of calf mass and key stabilizer when edging on tiny climbing footholds.","cues":["Lower heels fully below the block for a deep Achilles stretch, pause 2s to kill bounce, then press smoothly up"],"pit":["Bouncing rapidly through partial reps"]},"bw_weighted_pullup":{"rx":"3 sets × 4–6 reps | Rest 3min","vbt":"MV 0.30–0.50 m/s | Stop at >15–20% VL","sci":"Gold-standard benchmark for climbing vertical pulling strength. Neutral grip cuts anterior shoulder stress; VBT velocity cutoffs maximize neural strength gains.","cues":["Start from an active hang (scapulae gently depressed, never passive dead-hang sag)","Drive chest toward the bar, clear chin cleanly, and control the descent"],"pit":["Kipping or swinging legs for momentum","Half-repping or shrugging shoulders forward at the top"]},"bw_explosive_pullup":{"lf":"Bodyweight · Max Velocity Intent","rx":"3 sets × 3–5 reps | Rest 3min","vbt":"PV > 1.0 m/s | Stop at >15% peak-velocity drop","sci":"Specifically trains upper-body Rate of Force Development (RFD), carrying straight over to big dynos and explosive lock-offs.","cues":["Attach Enode Pro to waist in Peak Velocity (PV) mode","Pull explosively from a dead active hang to chest/lower sternum; stop the set if PV drops >15%"],"pit":["Turning explosive power sets into slow grinding endurance sets"]},"bw_one_arm_assist_pullup":{"rx":"3 sets × 3–5/side | Rest 3min","vbt":"MV 0.20–0.45 m/s | Strict lock-off","sci":"Direct strength bridge for breaking through f6c+ / V5+ big single-arm lock-offs and dynamic reaches.","cues":["Grab bar with working hand; use minimal pulley counterweight or low band on assist hand","Keep torso facing forward without twisting away from the working arm"],"pit":["Over-pulling with the assist hand so it becomes an uneven two-arm pull-up"]},"bw_dips":{"lf":"Bodyweight RPE 8–9 (Micro-Dose)","rx":"3 sets × RPE 8–9 | Rest 90s","vbt":"3s eccentric | Controlled lockout","sci":"Closed-chain pushing lift ideal for Monday lower-day micro-dosing to hit 2×/wk chest frequency with near-zero CNS cost while strengthening climbing mantles.","cues":["Lean torso ~15° forward to bias chest; lower to parallel upper arms with shoulders packed down"],"pit":["Dropping too deep into sharp anterior shoulder stretch","Shrugging shoulders up toward ears"]},"bw_pushup":{"lf":"Bodyweight RPE 8–9","rx":"3 sets × 15–20 reps | Rest 60s","vbt":"Add Scapular Protraction (Plus) at top","sci":"Adding scapular protraction at lockout activates serratus anterior for flush scapulothoracic stability—a zero-risk alternative for upper micro-dosing.","cues":["Keep rigid head-to-heel line, elbows at 45°, and push upper back slightly rounded at the top"],"pit":["Sagging hips or piking glutes"]},"bw_copenhagen":{"lf":"Bodyweight Iso (Knee -> Ankle Progression)","rx":"3 sets × 25s/side | Rest 60s","vbt":"20–30s hold per side","sci":"Slashes groin/adductor strain risk and strengthens pelvic lockdown for stemming, drop-knees, and wide rock-overs.","cues":["Side-plank with top inner knee (easier) or ankle (harder) on bench; drive hips into a straight line and hover lower leg"],"pit":["Letting hips sag or rolling pelvis backward"]},"bw_eccentric_calf":{"lf":"Bodyweight or Light Single DB","rx":"3 sets × 10–12/side | Rest 60s","vbt":"2s concentric / 4–5s slow eccentric","sci":"Core of the Alfredson Achilles remodeling protocol: ultra-slow eccentric loading aligns Achilles collagen to protect running, drop jumps, and toe-edging.","cues":["Rise up using both feet on a step edge, then shift to one foot and lower over 4–5 full seconds below step level"],"pit":["Dropping too quickly into bounce—fails to trigger tendon remodeling"]},"bw_kot_calf":{"lf":"Bodyweight Wall-Lean","rx":"3 sets × 15–20 reps | Rest 60s","vbt":"Full ROM control | 1s top pause","sci":"Strengthens flexor hallucis longus (FHL) and deep calf in bent-knee dorsiflexion, boosting big-toe clawing power in soft climbing shoes (e.g. Drago).","cues":["Lean hands against wall, bend knees forward over toes, and keep knee angle bent while pressing through the big toe"],"pit":["Sneaking knees straight as you rise up"]},"bw_tibialis_raise":{"lf":"Wall Lean (Further Feet = Harder)","rx":"3 sets × 20–25 reps | Rest 60s","vbt":"1s peak dorsiflexion | Train to deep burn","sci":"Tibialis anterior is the primary shock absorber on every landing (drop jumps, bouldering falls, running), offloading up to 30% of impact before it hits the patellar tendon.","cues":["Rest glutes and back against wall, step 1–2 foot-lengths out, lock knees straight, and pull toes maximally upward for 1s"],"pit":["Bending knees or rushing reps without full top squeeze"]},"bw_nordic_curl":{"lf":"Bodyweight Eccentric (Hand Catch)","rx":"3 sets × 5–6 reps | Rest 2min","vbt":"4–5s slow forward eccentric lower","sci":"Evidence-backed gold standard shown to cut hamstring strain rates by >50%, protecting forceful bouldering heel hooks.","cues":["Anchor ankles while kneeling; keep shoulder-hip-knee in one straight line (no hip bend) and lower as slowly as possible before catching with hands"],"pit":["Piking at the hips to escape hamstring tension"]},"bw_ghr":{"lf":"Bodyweight Full ROM","rx":"3 sets × 8–10 reps | Rest 90s","vbt":"3s eccentric | Smooth drive up","sci":"Integrates knee flexion and hip extension simultaneously to forge complete posterior-chain armor.","cues":["Set footplate so knees sit just behind the pad; drive toes into plate and squeeze glutes to pull torso upright"],"pit":["Hyperextending the lumbar spine on descent"]},"bw_lizard_rotation":{"lf":"Dynamic Flow · Deep Breathing","rx":"2 sets × 5–8/side","vbt":"Exhale sink / Inhale rotate | 1–2s pause","sci":"Unlocks hip flexors, thoracic rotation (preventing lumbar/shoulder compensation), and anterior fascial glide—essential before heavy squats or bouldering.","cues":["Step right foot outside right hand from plank; lock rear knee straight and drive rear heel back","Sink hips 1–2s, then rotate mid-back to reach right hand toward the ceiling, eyes following fingers"],"pit":["Whipping the arm behind the back instead of rotating the thoracic spine","Letting the rear knee sag soft"]},"bw_ankle_dorsiflexion":{"lf":"Pain-Free End-Range Pressure","rx":"2 sets × 15/side","vbt":"2s end-range pause","sci":"Unlocks deep squats without butt-wink, flat-heel ATG splits, and high-step wall mobility.","cues":["Half-kneeling facing a wall (or weighted knee); glue front heel down and drive knee past the 2nd toe"],"pit":["Lifting heel off the floor or collapsing the arch inward"]},"bw_single_leg_balance":{"lf":"Barefoot","rx":"3 sets × 45s/side","vbt":"45s eyes-closed + 8 Warrior-III hinges","sci":"Removes visual compensation to sharpen foot-intrinsic, ankle, and glute-medius proprioception for tiny footholds and slab balance.","cues":["Grip floor with barefoot tripod, hold 45s eyes-closed steadily, then open eyes for controlled Warrior-III hinges with level hips"],"pit":["Holding breath rigidly or letting the foot arch collapse flat"]},"bw_couch_stretch":{"lf":"Gentle Deep Stretch","rx":"2 sets × 60s/side","vbt":"60–90s static hold per side","sci":"Releases rectus femoris tightness caused by sitting and heavy squatting, directly decompressing anterior patellar pull.","cues":["Place rear shin against wall, step front foot forward into lunge, and squeeze rear glute into posterior pelvic tilt—do not arch lower back"],"pit":["Hyperextending lower back to force torso upright while missing the quad stretch"]},"bw_90_90_hip":{"lf":"Hands-Free Progression","rx":"2 sets × 10 reps","vbt":"Slow 8–10 transitions per side","sci":"Unlocks frog-hip wall proximity and drop-knee internal rotation while reducing valgus MCL torque on the knees.","cues":["Sit with both knees at 90°, spine tall, and actively rotate knees smoothly from side to side"],"pit":["Slouching heavily and sliding hips across the mat"]},"bw_hanging_leg_raise":{"lf":"Strict Zero-Swing Control","rx":"3 sets × 8–12 reps | Rest 90s","vbt":"1s posterior-tilt top pause","sci":"Integrates core flexion with hanging body tension, mirroring foot-cut recovery onto steep overhangs.","cues":["Hang strictly (use ab straps if forearms are cooked), curl pelvis toward chest first, raise toes to bar, and control descent with zero swing"],"pit":["Swinging legs using hip-flexor momentum"]},"bw_drop_jump":{"lf":"20–30cm Box · Low Reps, High Freshness","rx":"3 sets × 4–5 reps | Rest 2min","vbt":"Instant elastic rebound / soft stick | Full 2min rest","sci":"Osteocytes respond best to high strain-rate (4–6×BW GRF), low-rep, well-rested impacts. Perform right after squat warmups and before working sets to trigger PAP and boost squat VBT velocity!","cues":["Stand on a 20–30cm box and step off naturally into freefall—never jump upward off the box","Rebound off the balls of both feet like a spring (or absorb into a clean athletic stick)","Immediately skip if knee pain ≥3/10 or readiness is Yellow/Red"],"pit":["Using a box >45cm and slamming knees","Doing drop jumps after fatiguing heavy squats (high ACL/patellar injury risk)"]},"bw_pogo_hops":{"lf":"Quick, Quiet Ground Contact","rx":"3 sets × 30s | Rest 60s","vbt":"25–30s crisp elastic hops","sci":"High-frequency, short ground-contact stretch-shortening cycle (SSC) hops boost Achilles spring stiffness and bone density; ideal pre-run warmup.","cues":["Keep knees nearly straight and bounce purely from ankles, dorsiflexing toes before each landing","Aim for light, quiet, springy contacts—not heavy stomping"],"pit":["Deeply bending knees into squat jumps","Slamming heels loudly into the ground"]},"bw_multi_hops":{"lf":"Multi-Plane · Stick Every Landing","rx":"3 sets × 8 hops/side | Rest 90s","vbt":"2s solid stick per hop","sci":"Bone science shows multi-directional (lateral/diagonal) impacts prevent osteocyte desensitization better than pure vertical jumps while fortifying single-leg bouldering landings.","cues":["Hop single-leg along a cross/star pattern; land with knee aligned over toes and freeze cleanly for 2s"],"pit":["Allowing knee valgus collapse on landing"]},"sp_density_hang_40":{"rx":"10 rounds × (10s pull / 50s rest)","vbt":"10s pull / 50s rest × 10 rounds","tm":"40% Pulley Remodel 10s/50s×10","sci":"Based on Keith Baar tendon science and Abrahangs: gentle ~40% foot-on-floor loading creates fluid shear that pumps nutrients into hypovascular A2/A4 finger pulleys for collagen remodeling with zero muscular fatigue.","cues":["Keep BOTH feet firmly on the floor! Use 20mm edge in Half-Crimp or 3-Finger Drag","Apply smooth ~40% max pull for 10 seconds, then completely release for 50 seconds","Perform on rest days or >6 hours separated from hard climbing"],"pit":["Lifting feet off the floor and turning tendon rehab into a max hang","Pushing through sharp, localized finger pain"]},"sp_max_hang_20mm":{"rx":"5 sets × 7s | Rest 3min","vbt":"7–10s max hang | Mandatory 3min full rest","tm":"Max Hang 7s/180s×5","sci":"Lattice gold standard for maximal finger strength: 85–95% MVC short isometric holds maximize motor-unit recruitment for small crimps and 3-finger drags.","cues":["Warm up 15min thoroughly; perform 100% neurally fresh (never after heavy barbells)","Use strict Half-Crimp (90° PIP, NO thumb lock) or 3-Finger Drag","Drop off immediately if finger form begins to open up"],"pit":["Heavy weighted Full-Crimp hangs (high A2 pulley rupture risk)","Cutting rest below 2min and turning neural strength into anaerobic pump"]},"sp_repeaters_7_3":{"rx":"4 sets × (7s/3s × 6) | Rest 3min","vbt":"7s on / 3s off × 6 per set | Rest 3min","sci":"Expands local forearm capillary density and improves intra-set muscle re-oxygenation (SmO2) and H+ buffering for sustained power-endurance routes.","cues":["Load at 65–75% MVC with steady breathing","Shake out briskly during the 3s off-phase without stretching rest to 4s"],"pit":["Stacking repeaters on the same day as max hangs or campus board"]},"sp_overcoming_iso_block":{"lf":"85–95% Pull vs Immovable Anchor","rx":"5 sets × 5s/side | Rest 2min","vbt":"3–5s max-intent pull | Rest 2min","tm":"Overcoming Iso 5s/120s×5","sci":"Single-arm portable block pulling against a foot-anchored strap allows instant bailout and exact left-right force tracking (especially with a crane scale/Tindeq).","cues":["Adjust sling length to straight/slight-bent arm; ramp quickly to target force over 3–5s (3FD or Half-Crimp)","Pair with a force gauge to log peak force and RFD"],"pit":["Jerking violently at the start and shock-loading finger tendons"]},"sp_boulder_project":{"lf":"Project Grade | Mandatory 3–4m Rest/Burn","rx":"60–75m Limit Projecting","vbt":"60–75min | ≤12s per burn (1–4 hard moves)","sci":"Core breakthrough session to push top-end bouldering grade: high neural freshness and long rests let fingers and brain master hard slopers, deadpoints, and micro-footwork with zero pump.","cues":["Complete 10m progressive hangboard warmup + hip/ankle mobility flow first","Focus on 2–3 limit projects; enforce 3–4 min full rest between every single attempt","End the session immediately when power drops or skin overheats—zero junk mileage"],"pit":["Rapid-firing attempts and turning limit bouldering into pumped endurance","Forcing tiny crimps on Red readiness or pulley stiffness ≥3/10"]},"sp_boulder_tech":{"lf":"1–2 Grades Below Max · Quiet Feet","rx":"60m Technical Volume","vbt":"60min | Smooth, silent footwork drills","sci":"Pairs with strength/hypertrophy phases via Quiet Feet, Hover Hands, and sloper center-of-mass drills to build climbing efficiency without draining CNS or pulleys.","cues":["Wear sensitive soft shoes (e.g. Drago) to feel precise toe smears and micro-edges","Aim for crisp one-try repeats with minimal hand readjustments—no projecting"],"pit":["Getting tempted into the hardest new gym set and ruining Thursday upper-body recovery"]},"sp_boulder_4x4":{"lf":"4 Moderate-Hard Boulders × 4 Rounds | Rest 4m","rx":"4 rounds × 4 boulders | Rest 4min","vbt":"4 back-to-back problems | Rest 4min/round","sci":"Pushes forearms into high lactate and acidosis, training movement precision under deep pump for climbing power-endurance phases.","cues":["Pick 4 flowing, pulley-safe boulders you can send reliably; climb all 4 back-to-back per round","Never stack 4×4s on the same day as max hangboard"],"pit":["Choosing tiny tweaky crimps that risk pulley tears under heavy fatigue"]},"sp_ring_support":{"lf":"Rings Turned Out (RTO) 15–30s","rx":"3 sets × 25s | Rest 90s","vbt":"20–30s rigid static hold","sci":"Unstable rings recruit every cuff and shoulder-girdle stabilizer at once, cultivating full-body climber tension.","cues":["Lock elbows straight, push shoulders firmly down away from ears, and rotate palms outward (RTO)"],"pit":["Shrugging into the neck or shaking in hyperextended elbows"]},"sp_atg_sled_reverse":{"rx":"5–10m Warmup / Recovery","vbt":"5–10min continuous reverse pull (Zero Eccentric)","sci":"Ben Patrick's #1 knee-health staple: pure concentric work floods knee tissues with blood and synovial fluid with zero DOMS—ideal pre-squat or for patellar rehab.","cues":["Walk backward in short steps, rolling toe-to-heel and locking each knee fully straight"],"pit":["Leaning way back using bodyweight instead of driving through the quads"]},"sp_atg_poliquin_stepup":{"rx":"3 sets × 15/side | Rest 60s","vbt":"Light heel kiss | Pain-free control","sci":"Precision isolation of the VMO to align patellar tracking—premier rehab tool for anterior knee pain from running or bouldering landings.","cues":["Stand on a ~15cm slant step with heel elevated; keep free leg straight with toes pulled up and lightly kiss the heel to floor"],"pit":["Pushing off the free foot on the ground","Letting the working knee cave inward"]},"sp_band_ytwl":{"lf":"Ultra-Light Band · Strict Control","rx":"2 sets × Y-T-W-L Circuit","vbt":"8–10 reps/letter · 1s peak pause","sci":"Activates all four planes of scapular stability in 5 minutes to lubricate the shoulder capsule prior to pressing or climbing.","cues":["Keep shoulders depressed throughout and feel smooth scapular glide across the ribcage"],"pit":["Using too heavy a band and compensating with the lower back"]},"sp_zone2_bike":{"lf":"Nasal Breathing / Conversational Pace","rx":"40–60m Zone 2","vbt":"40–60min steady HR (65–72% HRmax)","sci":"Zero-eccentric aerobic base builder that accelerates inter-set and cross-day metabolite clearance. Strictly separate from Zone 4/5 days!","cues":["Lock heart rate at 65%–72% HRmax (~122–135 bpm) at 80–90 RPM cadence","Maintain strict nasal breathing or easy conversation—avoid drifting into Zone 3 gray zone"],"pit":["Stacking Zone 2 on the same day as Zone 4/5 HIIT","Letting HR creep up into moderate fatigue"]},"sp_zone2_run":{"lf":"Easy Nasal-Breathing Pace","rx":"40–50m Easy Run","vbt":"40–50min steady Zone 2 run","sci":"Adds rhythmic low-grade weight-bearing impact over cycling to sustain Achilles elasticity and lower-body bone turnover; great after Sunday Pogo Hops.","cues":["Use quick cadence (175–180 spm) with soft short strides; slow to a walk immediately if HR spikes"],"pit":["Running too fast the day before Monday heavy squats"]},"sp_c2_z4":{"lf":"Z4 Threshold Pace (~2k Pace +6–10s/500m)","rx":"3 rounds × (8m work / 4m rest)","vbt":"8m hard / 4m easy × 3 rounds","tm":"C2 Z4 8m/4m ×3","sci":"Raises lactate threshold power so endurance holds steady under prolonged load. Keep strictly separated from Zone 2 days and never the day before limit bouldering.","cues":["Set Drag Factor 115–125 at 24–26 spm","Drive with legs first (60% leg / 20% hip / 20% arm); hook handle lightly with fingertips to save forearms"],"pit":["Death-gripping the handle and pumping forearms before climbing","Stacking on the same day as Zone 2"]},"sp_c2_z5_4x4":{"lf":"Z5 VO2max Pace (~2k Pace)","rx":"4 rounds × (4m hard / 3m easy)","vbt":"4m @ 90–95% HRmax / 3m easy × 4","tm":"C2 Z5 4×4 (4m/3m)","sci":"Gold standard for longevity and VO2max: expands left-ventricular stroke volume and aerobic ceiling, alternating bi-weekly with Week-A Z4.","cues":["Row 26–30 spm; build smoothly in minute 1 and hold >90% HRmax for minutes 2–4","Keep fingers relaxed in a light hook grip"],"pit":["Going out too hot in round 1 and crashing power in rounds 3–4"]},"sp_c2_z5_sprint":{"lf":"Sprint Pace (≤2k Pace)","rx":"5 rounds × (90s sprint / 90s rest)","vbt":"90s hard / 90s easy × 5 (or 60s × 6)","tm":"C2 90s/90s ×5","sci":"High-power short intervals drive peak cardiac output and anaerobic capacity in minimal time—great Week-B Z5 rotation.","cues":["Drive explosively off the footboard with flat back and locked core at 28–32 spm"],"pit":["Rounding the lower back under fatigue"]},"sp_c2_light_recovery":{"lf":"Very Easy Conversational Pace","rx":"20m Easy Flush Row","vbt":"20min @ 18–20 spm","sci":"Gentle metabolic flush after heavy upper hypertrophy days to stimulate systemic blood flow with zero added CNS fatigue.","cues":["Drag Factor ~110, light hook grip, keep HR strictly in low Zone 1–2"],"pit":["Pushing pace too hard and disrupting hypertrophy recovery"]},"bb_sumo_deadlift":{"rx":"3 sets × 3–5 reps | Rest 3–4min","sci":"Upright torso cuts lumbar shear while heavily engaging hip adductors—ideal rotation during lower-back fatigue blocks.","cues":["Wide stance with toes turned out 35°–45°, drive knees out over toes, wear straps and pull vertically"],"pit":["Letting hips shoot up early into a stiff-leg wide pull"]},"bb_pendlay_row":{"rx":"3 sets × 5–6 reps | Rest 2–3min","vbt":"PV > 0.9 m/s | Dead-stop reset each rep","sci":"Explosive dead-stop row from the floor maximizes upper-back concentric RFD while unloading continuous isometric lower-back strain.","cues":["Keep torso near parallel to floor; row explosively to lower sternum and reset on floor each rep"],"pit":["Standing progressively more upright into a cheating shrug"]},"bb_floor_press":{"rx":"3 sets × 5–6 reps | Rest 2–3min","vbt":"MV 0.35–0.55 m/s | 1s floor pause","sci":"Floor stop naturally protects the anterior shoulder capsule from over-extension, preserving heavy pressing drive during shoulder tweaks.","cues":["Lie flat on floor, lower until triceps gently rest dead-stop for 1s, then press explosively"],"pit":["Slamming elbows into the floor to bounce the bar"]},"bb_hip_airplane":{"lf":"Bodyweight or Light Rack Assist","rx":"2 sets × 6–8/side","vbt":"Slow pelvic open & close","sci":"Trains active single-leg internal/external hip rotation under load, directly improving flagging and wall-twist control.","cues":["Hinge into a single-leg T-stance with soft standing knee; slowly open pelvis to ceiling then close inward"],"pit":["Letting the standing knee wobble alongside pelvic rotation"]},"db_arnold_press":{"rx":"3 sets × 8–12 reps | Rest 90s","vbt":"Smooth rotation | 3s eccentric","sci":"Extends vertical pressing ROM and integrates shoulder external rotation for intense anterior/medial delt stimulus.","cues":["Start palms facing you; smoothly rotate outward to palms-forward as you press to lockout"],"pit":["Snapping the rotation abruptly and aggravating the shoulder"]},"db_rear_delt_fly":{"rx":"3 sets × 15 reps | Rest 60s","vbt":"Soft elbows wide sweep | 1s peak pause","sci":"Builds rear delt mass and balances heavy pressing; chest support removes all lower-back cheating.","cues":["Lie prone on a 30° bench, keep soft elbows, and sweep weights outward in a wide arc rather than pinching traps"],"pit":["Going too heavy and turning it into a shrugged mid-back row"]},"db_incline_curl":{"rx":"3 sets × 10–12 reps | Rest 75s","vbt":"3s eccentric | Upper arms behind torso","sci":"Shoulder extension places the biceps long head at peak length for elbow-friendly stretch-mediated hypertrophy.","cues":["Lie back on a 45° bench letting arms hang behind torso; pin elbows back and curl smoothly"],"pit":["Swinging elbows forward so front delts take over"]},"db_lu_raise":{"rx":"3 sets × 12 reps | Rest 75s","vbt":"Slow full overhead arc","sci":"Extends standard lateral raises all the way overhead to train delts alongside upward scapular rotation needed for climbing.","cues":["Use light dumbbells; raise laterally to horizontal, externally rotate thumbs up, and arc overhead to touch"],"pit":["Going too heavy and swinging the torso"]},"db_suitcase_carry":{"rx":"3 sets × 30s/side | Rest 60s","vbt":"Walk 30s/side | Zero torso lean","sci":"Halves total grip load vs bilateral carries while creating massive contralateral oblique and QL anti-lateral stability.","cues":["Hold one dumbbell/KB, stand tall with completely level shoulders, and walk with controlled rhythm"],"pit":["Collapsing toward the weight or leaning away to counterbalance"]},"cb_straight_arm_pulldown":{"rx":"3 sets × 12–15 reps | Rest 75s","vbt":"1s pause at thighs | Full top stretch","sci":"Completely bypasses elbow flexion and forearm fatigue—perfect for adding lat volume when arms are cooked from climbing or deadlifts.","cues":["Hinge 30°, lock soft elbows, and sweep the bar/rope down in an arc to your front thighs using pure lats"],"pit":["Bending elbows and turning it into a triceps pushdown"]},"cb_bayesian_curl":{"rx":"3 sets × 10–12/side | Rest 60s","vbt":"3s eccentric | Constant tension","sci":"Combines behind-the-body long-head stretch with constant cable resistance—widely regarded as the highest-efficiency biceps curl.","cues":["Step half a pace forward facing away from low pulley, lock upper arm slightly behind torso, and curl to peak squeeze"],"pit":["Swinging the upper arm forward"]},"cb_woodchopper":{"lf":"Explosive Concentric / 3s Eccentric","rx":"3 sets × 10/side | Rest 60s","vbt":"Explosive rotation / slow controlled return","sci":"Mirrors the hip-to-thoracic oblique power chain used on big wall twist-locks and cross-throughs.","cues":["Keep arms straight like a rigid lever; drive rotation from feet, hips, and thoracic spine, then resist the eccentric return"],"pit":["Pulling across with bent arms while keeping torso frozen"]},"mc_leg_press":{"rx":"3 sets × 10–12 reps | Rest 2min","vbt":"Full ROM | Soft lockout (no hyperextension)","sci":"Zero spinal or upper-back load for high-volume quad work—great Yellow-day substitute for heavy barbell squats.","cues":["Place feet mid-low on sled; lower deep until thighs approach chest without curling lower back off the pad"],"pit":["Hyperextending locked knees at the top","Letting lower back round off the backrest"]},"mc_adductor":{"rx":"3 sets × 12–15 reps | Rest 60s","vbt":"1s peak squeeze | 3s eccentric","sci":"Adductor magnus is a hidden powerhouse out of the squat hole and directly strengthens stemming and pinch-volume clamping on boulders.","cues":["Open to a comfortable full stretch, squeeze smoothly together, and pause 1s at peak contraction"],"pit":["Rocking torso forward to heave the pads together"]},"mc_lat_pullover":{"rx":"3 sets × 10–12 reps | Rest 75s","vbt":"1s bottom hold | 3s eccentric","sci":"Transfers load directly through elbow pads to eliminate 100% of grip and forearm fatigue for pure lat hypertrophy.","cues":["Press elbows firmly into pads, keep shoulders depressed, and sweep cleanly down to the lower abdomen"],"pit":["Crunching chest forward with abs to cheat the bottom"]},"bw_lockoff_iso":{"lf":"Bodyweight or Light Load (L/R Symmetry)","rx":"3 sets × 12s/angle | Rest 2min","vbt":"10–15s static lock @ 90° | Rest 2min","sci":"Targets static staying-power of the holding arm while reaching far with the opposite hand on steep walls.","cues":["Pull to strict 90° or 120° elbow angle and freeze completely; progress by releasing one hand to touch opposite shoulder for 3–5s"],"pit":["Swinging excessively or shrugging shoulders while holding breath"]},"bw_scapular_pullup":{"lf":"Bodyweight Warmup","rx":"2–3 sets × 10–12 reps | Rest 45s","vbt":"2s depressed-scapula pause","sci":"Essential neural primer before climbing or pull-ups: teaches lower-trap engagement before elbow bend, fixing shoulder impingement.","cues":["From dead hang with elbows locked straight, pull shoulder blades down and back to elevate body 3–5cm"],"pit":["Bending elbows to fake height"]},"bw_skin_the_cat":{"lf":"Ultra-Slow Control (Toe-Touch Regression)","rx":"2 sets × 3–5 reps | Rest 90s","vbt":"Gentle 10s German Hang pause","sci":"Unlocks shoulder extension mobility and conditions the distal biceps tendon to prevent gaston/undercling injuries.","cues":["Tuck knees tight and rotate slowly backward through the rings to a pain-free German Hang, pause briefly, and reverse under full control"],"pit":["Dropping uncontrollably into the bottom (shoulder dislocation risk)"]},"sp_atg_pancake":{"rx":"3 sets × 45s","vbt":"45–60s deep-breath hold per set","sci":"Directly dictates how close you can glue your pelvis to vertical and overhanging walls, dramatically reducing arm load.","cues":["Sit straddled (elevate hips on a yoga block if needed), keep spine tall, and fold forward from the hip crease"],"pit":["Slumping pelvis backward and rounding upper back toward the floor"]},"sp_boulder_arc":{"lf":"Very Easy Grade · Light 3/10 Pump Only","rx":"1–2 sets × 20m","vbt":"20–30min continuous wall traversal","sci":"Zone 2 for forearms (AeroCap): sustained mild vasodilation stimulates forearm capillarization to speed recovery between holds.","cues":["Traverse easy jugs continuously; shake out immediately whenever pump rises above 3/10, keeping breathing calm"],"pit":["Climbing too hard and pumping out in 5 minutes"]},"sp_box_jump":{"lf":"50–60cm Box · Quiet Land & Step Down","rx":"3 sets × 4–5 reps | Rest 2min","vbt":"Reset every jump | Never jump down","sci":"Activates fast-twitch lower-body fibers with low landing impact—ideal Yellow-day or joint-friendly PAP primer before squats.","cues":["Explode upward from a shallow dip, land quietly on top, and ALWAYS step down one foot at a time"],"pit":["Chasing ego box height with knee-tuck acrobatics","Jumping repeatedly down off the box onto knees"]},"sp_pilates_reformer":{"lf":"Precision Spring Resistance · Breath & Alignment","rx":"50m Wednesday Recovery","vbt":"50min full-body precision control","sci":"Scheduled on Wednesday deep recovery day: spring tension decompresses fascia after Monday heavy legs while sharpening pelvic alignment and spinal control for climbing.","cues":["Pair lateral ribcage breathing with slow eccentrics and neutral-pelvis precision; follow later with float/recovery"],"pit":["Treating Pilates as a heavy grinding failure workout"]},"sp_compex_recovery":{"lf":"Clear Pain-Free Muscle Twitch (MI-Sensor)","rx":"24m Post-Session / Recovery Day","vbt":"24min auto-sweeping pulse program","sci":"Low-frequency non-fatiguing NMES pumps venous return and releases endorphins—ideal for flushing forearms and quads after hard bouldering or heavy legs.","cues":["Place electrodes off bony landmarks and run MI-Sensor scan to calibrate daily muscle response"],"pit":["Applying high intensity directly over acute tendon tears or swelling"]},"sp_nsdr":{"lf":"Supine Guided Relaxation","rx":"15–20m Any Day / Red Day","vbt":"15–20min autonomic down-regulation","tm":"NSDR 15m Deep Reset","sci":"Shown to lower sympathetic cortisol and accelerate motor-skill synaptic consolidation—zero-cost tool to rebound next-day HRV after heavy CNS load or poor sleep.","cues":["Lie flat in a dark room/eye mask and follow body-scan breath cues without forcing sleep"],"pit":["Scrolling your phone while listening"]},"sp_zone2_elliptical":{"lf":"Nasal-Breathing Steady HR","rx":"45m Zone 2","vbt":"45min steady HR (65–72% HRmax)","sci":"Zero ground impact while circulating blood across both upper and lower limbs—great Zone 2 alternative when knees or ankles feel tight.","cues":["Stand tall without leaning on handles; hold HR strictly in 65%–72% HRmax"],"pit":["Cranking resistance too high into anaerobic quad burn"]},"sp_sauna_bemer_air":{"lf":"Heat + Microcirculation + Pneumatic Boots","rx":"Monday Post-Lift Recovery","vbt":"Sauna 20–30m + BEMER + Air Relax 30m","sci":"Heat triggers heat-shock proteins and vasodilation WITHOUT blunting hypertrophy signals (unlike ice baths), pairing with BEMER and Air Relax to speed recovery after Monday heavy legs.","cues":["Hydrate with electrolytes pre/post sauna; prioritize infrared sauna over cold plunge right after lifting"],"pit":["Jumping into a 10°C ice bath within 4–6h of heavy lifting or tendon remodeling (blunts anabolic signaling)"]},"sp_cryo_float":{"lf":"Non-Strength Recovery Window Only (Wed/Fri)","rx":"Wed / Fri Recovery Day","vbt":"Cryo 3m + Float 60m","sci":"Placed cleanly on non-lifting Wednesday (or Friday) well outside the 4–6h post-strength anabolic window to maximize systemic inflammation relief and HRV rebound.","cues":["Ensure >6 hours have elapsed since heavy strength or tendon remodeling before entering Cryo/cold plunge"],"pit":["Doing Cryo or ice bath immediately after Monday lower or Thursday upper lifting"]},"sp_medball_chest_pass":{"lf":"3–5kg Medball · 100% Explosive Velocity","rx":"3 sets × 5 reps | Pre-Press PAP Primer","vbt":"High strain-rate throw + elastic catch | Rest 90s","sci":"Mechanostat bone remodeling is strictly site-specific: wall-rebound medball passes deliver high strain-rate loading to the distal radius and humerus without 90° wrist hyperextension (TFCC-safe), doubling as pre-bench PAP.","cues":["Stand 1.5–2m from wall holding a 3–5kg medball at chest with elbows tucked ~45°","Launch explosively into the wall prioritizing peak release velocity over heavy weight","Absorb the rebound with soft elbows and neutral wrists (never fold wrists back), then fire again"],"pit":["Picking too heavy a ball so throws become slow and lose osteogenic/PAP effect","Shrugging shoulders or jamming hyperextended wrists on the catch"]},"bw_incline_plyo_pushup":{"lf":"Bodyweight · 45–60cm Box / Bench","rx":"3 sets × 5 reps | Rest 90s (Pre-Push)","vbt":"5–10cm crisp lift-off + soft catch | No flat floor slams","sci":"Small-amplitude explosive push-offs on a 45–60cm box generate ~1.4–1.6×BW high strain-rate axial impulse for distal radius bone density while slashing wrist dorsiflexion angle to protect climbers' TFCC.","cues":["Brace hands firmly on a stable 45–60cm box or bolted bench in a rigid plank","Dip briskly and explode upward so hands clear the box by 5–10cm (no clapping needed)","Catch elastically through soft elbows with packed shoulders"],"pit":["Clapping flat-floor plyo push-ups that slam wrists and aggravate TFCC/wrist flexors","Sagging core so shock transfers to the lower back"]},"sp_medball_slam":{"lf":"4–8kg Dead-Bounce Slam Ball · Max Intent","rx":"3 sets × 5–6 reps | Rest 60–90s","vbt":"Pure concentric power · Zero DOMS · Zero wrist impact","sci":"Pure concentric overhead acceleration loads the humerus, shoulder girdle, and thoracolumbar spine at high strain rates with zero wrist landing impact or pulley wear—safest upper osteogenic/RFD option on wrist-sensitive or Yellow days.","cues":["Stand shoulder-width and extend the ball tall overhead with full thoracic & hip extension","Snap abs and lats explosively to slam the ball vertically between your feet","Squat smoothly to pick up and reset breathing before every maximal rep"],"pit":["Patting the ball down with arms alone without engaging lats and core","Using a bouncy medball without guarding your face"]}};
const MESO_NOTE_EN = {"30°斜凳 · 3秒离心 (稳守胸肌MV底线)":"30° incline · 3s eccentric (chest MV anchor)","4.5s极慢离心护跟腱":"4.5s slow eccentric for Achilles tendon remodeling","4秒慢离心防高尔夫球肘":"4s slow eccentric to prevent golfer's elbow","4秒离心肩袖外旋":"4s eccentric rotator-cuff external rotation","65–72% HRmax 鼻呼吸 · 错开 Z4/Z5 日":"65–72% HRmax nasal breathing · separate from Z4/Z5 days","MV 0.30-0.50 m/s | 掉速 > 20% 停":"MV 0.30–0.50 m/s | Stop if VL > 20%","MV 0.30-0.50 m/s | 掉速 > 20% 停 | SBD腰带护膝":"MV 0.30–0.50 m/s | Stop >20% VL | SBD belt & sleeves","MV 0.30-0.48 m/s | 严格 10-15% 掉速停":"MV 0.30–0.48 m/s | Strict 10–15% VL cutoff","MV 0.30-0.48 m/s | 严格 10-15% 掉速停 | SBD腰带护膝":"MV 0.30–0.48 m/s | Strict 10–15% VL | SBD belt & sleeves","MV > 0.65 m/s | 极速轻载不力竭":"MV > 0.65 m/s | Fast, crisp, far from failure","MV > 0.65 m/s | 极速轻载不力竭 | SBD腰带护膝":"MV > 0.65 m/s | Fast deload reps | SBD belt & sleeves","RFD 神经激活 · PV > 1.0 m/s":"RFD neural primer · PV > 1.0 m/s","上胸持续张力充血":"Constant-tension upper-chest pump","与 Z2 日严格错开 · 轻勾手柄":"Separate from Z2 days · light hook grip to spare forearms","严格双脚踩地 40% 拉力 · 滑轮营养泵":"Feet strictly on floor (~40% load) · pulley nutrition pump","副交感神经重启 · 拉高次日 HRV":"Parasympathetic reset · boosts next-day HRV","单臂弧形轨迹 · 护腰抗旋":"Unilateral arc path · spine-friendly anti-rotation","单边后侧链保底与骨盆纠偏":"Unilateral posterior-chain anchor & pelvic alignment","垂直推平衡":"Vertical pushing balance","对握护肩 · VBT监控":"Neutral grip (shoulder-safe) · VBT tracked","强制佩戴助力带！MV 0.30-0.50 m/s | 掉速 > 20% 停":"Straps Required! MV 0.30–0.50 m/s | Stop >20% VL","强制佩戴助力带！MV 0.30-0.48 m/s | 严格 10-15% 掉速停":"Straps Required! MV 0.30–0.48 m/s | Strict 10–15% VL","强制佩戴助力带！MV > 0.65 m/s | 极速轻载不力竭":"Straps Required! MV > 0.65 m/s | Fast deload reps","打开髋屈肌与胸椎":"Open hip flexors & thoracic spine","拮抗腕背伸":"Antagonist wrist extension balance","攀岩垂直拉力底线":"Climbing vertical-pull strength anchor","攀岩极限突破周期 (f6c+)":"Limit Climbing Breakthrough Block (f6c+)","每次尝试强制休 3-4 分钟":"Mandatory 3–4m full rest between attempts","水平推肥大/MV保底":"Horizontal push hypertrophy / MV anchor","润滑肩关节":"Lubricate shoulder capsule","激活肩胛稳定":"Activate scapular stability","直立躯干前链保底 · 解放下背":"Upright quad anchor · spares lower back","肩袖保护":"Rotator cuff protection","胸肌彻底充血":"Full chest hypertrophy finish","膝前减震防线":"Anterior knee shock-absorption shield","自动排在下肢主项前：股骨颈/胫骨成骨冲击 + PAP":"Pre-squat primer: femoral neck/tibia osteogenic impact + PAP","自动排在上肢主项前：桡骨远端/肱骨高应变率成骨 + PAP 激活 (护腕)":"Pre-press primer: distal radius/humerus osteogenic impact + PAP (wrist-safe)","赤脚闭眼本体感觉":"Barefoot eyes-closed proprioception","跟腱弹簧刚性 + 成骨微刺激":"Achilles spring stiffness + osteogenic micro-stimulus","骨盆中立与核心分节控制":"Neutral pelvis & segmental core control","髌腱重载等长胶原重塑":"Heavy patellar isometric collagen remodeling","高质量容量与静音脚法":"High-quality volume & quiet footwork","高质量容量与静音脚法 · 严禁死磕超纲线路":"High-quality volume & quiet footwork · no limit projecting","高踩脚踝背屈":"Ankle dorsiflexion for high steps","无离心膝周滑液灌注":"Zero-eccentric knee synovial flush","ATG 全屈膝韧性":"ATG full knee-flexion resilience","顶峰收缩2秒 · 挂脚防抽筋":"2s peak squeeze · heel-hook cramp prevention","核心抗侧屈收尾":"Anti-lateral core finisher","三角肌中束宽度":"Lateral delt width","补齐胸肌 2次/周 黄金频率，零CNS消耗":"Hits 2×/wk chest frequency with near-zero CNS cost","补齐肩部 2次/周 频率":"Hits 2×/wk delt frequency","低冲击 PAP 激活，走下跳箱":"Low-impact PAP primer · step down off box","零腕冲击上肢成骨/RFD维持":"Zero-wrist-impact upper bone / RFD maintenance","减载周降为轻松划船":"Deload week: easy aerobic flush row","温和保持髋关节活动度":"Gentle hip mobility maintenance","基础拉伸与营养补充":"Basic Mobility & Nutrition","45分钟技术容量局":"45m Technical Volume","75分钟技术容量局":"75m Technical Volume","60分钟技术抱石":"60m Technical Bouldering","75分钟 f6c+ Projecting":"75m f6c+ Limit Projecting","45秒 @ 60°-70°":"45s @ 60°–70° Knee","4次 @ 25-30cm":"4 reps @ 25–30cm Box","50分钟 (AM)":"50m (AM)","35分钟 Zone 2":"35m Zone 2","48分钟 Zone 2":"48m Zone 2","激活热身":"Activation Warmup","肩袖激活":"Rotator Cuff Warmup","5次@72% 极速记忆":"5 reps @ 72% Speed Reps","5次@75% 极速记忆":"5 reps @ 75% Speed Reps","10轮 × (10s拉/50s休)":"10×(10s pull / 50s rest)","4分做/3分休 ×4 (PM)":"4×(4m work / 3m rest) PM","8分做/4分休 ×3 (PM)":"3×(8m work / 4m rest) PM","8跳/侧":"8 hops/side","借力推举强化全身 RFD":"Push press builds full-body overhead RFD","润滑肩峰下间隙":"Lubricate subacromial space","过头垂直推力":"Overhead vertical pressing strength","上胸深度拉伸":"Deep upper-chest stretch-mediated hypertrophy","胸大肌泵感":"Full pectoral hypertrophy pump","中束立体感":"Medial delt width & 3D shoulder cap","三头长头拉伸肥大":"Overhead long-head triceps stretch hypertrophy","唤醒下斜方":"Activate lower traps & scapular depression","垂直拉力核心":"Core vertical pulling strength","单臂弧形划船":"Unilateral arc row · spine-friendly","背阔肌全行程拉伸":"Full-ROM lat stretch hypertrophy","肩袖外旋":"Rotator cuff external rotation","肱桡肌锁臂厚度":"Brachioradialis thickness for lock-offs","补充胸部 MV 有效组数":"Meets chest MV effective set floor","垂直拉力底线 (高效控CNS)":"Vertical-pull anchor (CNS-efficient)","下肢前后链平衡":"Lower-body anterior/posterior balance","肩袖平衡":"Rotator cuff balance","178 高步频鼻呼吸 · 错开 Z4/Z5 日":"178 spm nasal breathing · separate from Z4/Z5 days","轻勾手柄防炸前臂 · 错开 Z2 日":"Light hook grip to spare forearms · separate from Z2 days","ATG 深度开髋":"Deep ATG hip mobility","旅途倒时差/消除赶路交感疲劳":"Jet-lag reset & travel sympathetic relief","长时间乘机/坐车后缓解髋踝僵硬（可跳过）":"Relieves hip/ankle stiffness after flights/drives (optional)","缓解长途步行/乘车后下背与髋屈肌紧张":"Eases lower-back & hip-flexor tightness from travel","保持睡眠质量与次日活力":"Protects sleep quality & next-day energy","维持跟腱弹性刚性与成骨微冲击":"Maintains Achilles stiffness & osteogenic micro-impact","RPE 7.5 不力竭 · 维持下肢神经记忆":"RPE 7.5 submax · maintains lower-body neural drive","保后侧链张力":"Preserves posterior-chain tension","维持上肢水平推力":"Maintains horizontal pushing strength","维持背部拉力底线":"Maintains back pulling baseline","垂直推+核心抗侧屈二合一":"Vertical press + anti-lateral core combo","三角肌中束快速充血":"Quick medial-delt pump","维持肱桡肌与肘部韧性":"Maintains brachioradialis & elbow resilience","酒店单车/椭圆机维持血浆容量与线粒体":"Hotel bike/elliptical preserves plasma volume & mitochondria","便携指力块/门框 40–55% 拉力，保滑轮刚性零伤病风险":"Portable block/doorframe 40–55% pull: keeps pulley stiffness safely","弹力带肩袖稳定性维持":"Band rotator-cuff stability maintenance","拮抗推力保底":"Antagonist pushing baseline","核心与内收肌张力维持":"Core & adductor tension maintenance","跟腱刚性与骨密度微刺激":"Achilles stiffness & osteogenic micro-stimulus","靠墙勾脚保膝前减震防线":"Wall tibialis raises protect anterior knee shock absorption","顺便打卡目的地风景，全程鼻呼吸":"Easy scenic run · strict nasal breathing","旅途开髋":"Travel hip opener","原地弹性小跳保跟腱刚性":"In-place elastic hops preserve Achilles stiffness","脚垫枕头/台阶做纯自重 ATG 全屈膝分腿蹲":"Bodyweight ATG full-knee-flex split squat off pillow/step","台阶/门槛保跟腱胶原":"Step slow-eccentric calf for Achilles collagen","床沿/椅子即可完成，保髋内收与核心":"Bed/chair Copenhagen plank for adductors & core","胸椎开髋松解":"Thoracic & hip mobility opener","慢离心俯卧撑+前锯肌前引":"Slow-eccentric push-ups + serratus protraction","赤脚单腿平衡激活足底与臀中肌":"Barefoot single-leg balance for foot & glute medius","轻松探索目的地，鼻呼吸维持有氧基底":"Easy exploration run/walk · nasal breathing aerobic base","睡前髋关节灵活性":"Pre-bed hip mobility flow","下调交感神经与皮质醇，加速免疫修复；若极度疲惫直接睡觉":"Lowers cortisol & speeds immune recovery; sleep if exhausted","缓慢鼻呼气放松神经":"Slow nasal exhales to calm nervous system","不憋气、不出大汗，仅维持关节润滑":"No breath-holding or heavy sweat — gentle joint lubrication only","促进肩踝微循环":"Gentle shoulder & ankle circulation","重启期温和有氧唤醒":"Gentle aerobic primer during re-ramp","Foster sRPE + VBT 演示数据（可一键清除）":"Foster sRPE + VBT demo log (1-click clear)","可选 5 分钟松解":"Optional 5m mobility","10次激活":"10 reps primer","肩袖热身":"Cuff Warm-up","RPE 7.5 (留2-3次余力)":"RPE 7.5 (2–3 RIR)"};

function exEnPack(ex) { return ex ? (CORE_EX_EN[ex.id] || null) : null; }
function exScience(ex) {
  if (!ex) return "";
  if (!isEn()) return ex.science || "暂无补充";
  return ex.science_en || exEnPack(ex)?.sci || "";
}
function exCues(ex) {
  if (!ex) return [];
  if (!isEn()) return ex.cues || [];
  return (Array.isArray(ex.cues_en) && ex.cues_en.length) ? ex.cues_en : (exEnPack(ex)?.cues || []);
}
function exPitfalls(ex) {
  if (!ex) return [];
  if (!isEn()) return ex.pitfalls || [];
  if (Array.isArray(ex.pitfalls_en) && ex.pitfalls_en.length) return ex.pitfalls_en;
  if (exEnPack(ex)?.pit) return exEnPack(ex).pit;
  return (ex.pitfalls || []).map(p => {
    if (p.includes("脊柱中立")) return "Keep core braced & spine neutral; avoid momentum compensation";
    if (p.includes("手指握力")) return "Monitor finger/grip fatigue on heavy pulls during climbing blocks";
    return /[\u4e00-\u9fff]/.test(p) ? "" : p;
  }).filter(Boolean);
}
function exTimerLabel(ex) {
  if (!ex?.timer) return "";
  if (!isEn()) return ex.timer.label || "";
  return ex.timer.label_en || exEnPack(ex)?.tm || DOM_I18N.toEn(ex.timer.label || "");
}
function formatItemNote(noteStr) {
  if (!isEn() || !noteStr) return noteStr || "";
  const s = String(noteStr).trim();
  if (MESO_NOTE_EN[s]) return MESO_NOTE_EN[s];
  if (!/[\u4e00-\u9fff]/.test(s)) return s;
  // Handle dynamic prefixes like "⏬ 红灯熔断退阶自「...」" or "🔄 ..."
  let out = s;
  Object.entries(MESO_NOTE_EN).forEach(([k, v]) => {
    if (out.includes(k)) out = out.split(k).join(v);
  });
  if (/[\u4e00-\u9fff]/.test(out)) {
    out = out
      .replace(/当前等级\s*([^\s]+)\s*→\s*攻坚\s*([^\s·]+)\s*·\s*每把强制休\s*([^\s]+)/g, "Current $1 → Project $2 · Rest $3/burn")
      .replace(/按\s*([^\s]+)\s*匹配\s*(\d+mm)\s*边条\s*·\s*神经100%新鲜先挂板再上墙/g, "$2 edge matched for $1 · Hang fresh before wall")
      .replace(/退阶自「([^」]+)」/g, "Regressed from '$1'")
      .replace(/红灯熔断/g, "RED Override")
      .replace(/黄灯警惕/g, "Yellow Caution")
      .replace(/滑轮护指/g, "Pulley Guard")
      .replace(/护膝/g, "Knee Guard");
  }
  if (/[\u4e00-\u9fff]/.test(out)) out = DOM_I18N.toEn(out);
  return out;
}

function formatRxEn(ex, rawRx) {
  const s = rawRx || ex?.default_rx || "";
  if (!isEn()) return s;
  if (!rawRx) {
    if (ex?.default_rx_en) return ex.default_rx_en;
    const pk = exEnPack(ex); if (pk?.rx) return pk.rx;
    if (s === "3组 × 8-12次 | 休90s") return "3 sets × 8–12 reps | Rest 90s";
    if (s === "20-40分钟") return "20–40 min";
  }
  if (!/[\u4e00-\u9fff]/.test(s)) return s;
  // Clean structured conversion for exercise default_rx strings
  let out = s
    .replace(/(\d+)\s*组\s*×\s*(\d+(?:-\d+)?)\s*次\/侧/g, "$1×$2/side")
    .replace(/(\d+)\s*组\s*×\s*(\d+(?:-\d+)?)\s*次/g, "$1×$2")
    .replace(/(\d+)\s*组\s*×\s*(\d+(?:-\d+)?)\s*秒\/侧/g, "$1×$2s/side")
    .replace(/(\d+)\s*组\s*×\s*(\d+(?:-\d+)?)\s*秒/g, "$1×$2s")
    .replace(/(\d+)\s*轮\s*×/g, "$1 rounds ×")
    .replace(/组间休\s*/g, "Rest ")
    .replace(/休\s*(\d+)/g, "Rest $1")
    .replace(/分钟/g, "m")
    .replace(/秒\/侧/g, "s/side")
    .replace(/秒/g, "s")
    .replace(/次\/侧/g, "/side")
    .replace(/次/g, " reps")
    .replace(/卧推\/OHP主项前 PAP 激活/g, "Pre-press PAP primer")
    .replace(/深蹲\/硬拉前 PAP 激活/g, "Pre-squat/DL PAP primer")
    .replace(/上肢推日主项前/g, "Pre-upper push main lift")
    .replace(/双脚踩地/g, "Foot-on-floor")
    .replace(/极慢离心/g, "Slow eccentric")
    .replace(/每侧/g, "/side");
  if (/[\u4e00-\u9fff]/.test(out)) out = DOM_I18N.toEn(out);
  // Strip any remaining Chinese annotations after pipe if still untranslated
  if (/[\u4e00-\u9fff]/.test(out)) {
    const parts = out.split("|").map(p => p.trim()).filter(p => p && !/[\u4e00-\u9fff]/.test(p));
    if (parts.length) return parts.join(" | ");
    return `${patLabel(ex?.pattern || "")} · 3×8–10 | Rest 90s`;
  }
  return out;
}

function formatVbtEn(ex) {
  const s = ex?.vbt_target || "";
  if (!s) return "";
  if (!isEn()) return s;
  if (ex?.vbt_target_en) return ex.vbt_target_en;
  const pk = exEnPack(ex); if (pk?.vbt) return pk.vbt;
  if (s === "离心控制 2-3 秒 | 顶峰停顿") return "2–3s controlled eccentric | Peak pause";
  if (!/[\u4e00-\u9fff]/.test(s)) return s;
  const sp = ex.specialized || {};
  if (sp.vbt) {
    return `MV ${sp.vbt.target_mv_min}–${sp.vbt.target_mv_max} m/s · VL ≤${sp.vbt.vl_cutoff_pct}% (MVT ${sp.vbt.mvt_ms} m/s)`;
  }
  if (sp.bone) {
    return sp.bone.site === "upper"
      ? `High strain-rate impulse (${sp.bone.grf_bw}×BW) · ${sp.bone.wrist_safe ? "Wrist-safe" : "Control"} · Rest 90s`
      : `Quick elastic rebound / soft landing (${sp.bone.grf_bw}×BW) · Full rest 2min`;
  }
  if (sp.tendon) {
    const bits = [];
    if (sp.tendon.knee_angle_deg) bits.push(`${sp.tendon.knee_angle_deg}° knee flex`);
    if (sp.tendon.hold_sec) bits.push(`${sp.tendon.hold_sec}s isometric hold`);
    if (sp.tendon.eccentric_sec) bits.push(`${sp.tendon.eccentric_sec}s slow eccentric`);
    if (sp.tendon.load_pct_mvc) bits.push(`${sp.tendon.load_pct_mvc}% MVC`);
    if (bits.length) return bits.join(" · ");
  }
  if (sp.climbing) {
    const bits = [];
    if (sp.climbing.edge_mm) bits.push(`${sp.climbing.edge_mm}mm edge`);
    if (sp.climbing.grip_type) bits.push(sp.climbing.grip_type);
    if (sp.climbing.load_pct_mvc) bits.push(`${sp.climbing.load_pct_mvc}% MVC`);
    if (bits.length) return bits.join(" · ");
  }
  if (sp.cardio) {
    return `Zone ${sp.cardio.zone} (${sp.cardio.hr_pct_low}–${sp.cardio.hr_pct_high}% HRmax)`;
  }
  const cleaned = DOM_I18N.toEn(s);
  if (!/[\u4e00-\u9fff]/.test(cleaned)) return cleaned;
  return `${cnsLabel(ex.cns_load)} CNS · Controlled Tempo`;
}


function formatUnitEn(u) {
  const s = u || "kg";
  if (!isEn() || !/[\u4e00-\u9fff]/.test(s)) return s;
  return String(s)
    .replace(/\/\s*单手/g, "/hand")
    .replace(/\/\s*每手/g, "/hand")
    .replace(/\/\s*手/g, "/hand")
    .replace(/\/\s*单臂/g, "/arm")
    .replace(/\/\s*单侧/g, "/side")
    .replace(/\/\s*每侧/g, "/side")
    .replace(/\/\s*侧/g, "/side")
    .replace(/\/\s*每只/g, "/ea")
    .replace(/\/\s*只/g, "/ea")
    .replace(/\/\s*单腿/g, "/leg")
    .replace(/\/\s*双哑铃/g, " (pair)")
    .replace(/\/\s*双手/g, " total")
    .replace(/单手/g, "per hand")
    .replace(/每侧/g, "per side")
    .replace(/单侧/g, "per side")
    .replace(/双手/g, "total")
    .replace(/双哑铃/g, "pair")
    .replace(/总重/g, "total")
    .replace(/负重/g, "added")
    .replace(/配重/g, "load")
    .replace(/雪橇/g, "sled")
    .replace(/自重/g, "BW");
}


function formatMusclesEn(ex) {
  if (!ex) return "";
  if (!isEn()) return ex.muscles || "";
  if (ex.muscles_en) return ex.muscles_en;
  const mv2 = ex.muscles_v2;
  if (mv2 && (mv2.primary?.length || mv2.secondary?.length || mv2.tendons?.length)) {
    const parts = [];
    (mv2.primary || []).forEach(k => { const lbl = muscleV2Label(k); if (lbl && !parts.includes(lbl)) parts.push(lbl); });
    (mv2.secondary || []).slice(0, 2).forEach(k => { const lbl = muscleV2Label(k); if (lbl && !parts.includes(lbl)) parts.push(lbl); });
    (mv2.tendons || []).slice(0, 1).forEach(k => { const lbl = muscleV2Label(k); if (lbl && !parts.includes(lbl)) parts.push(lbl); });
    if (parts.length) return parts.join(" / ");
  }
  const s = String(ex.muscles || "");
  if (!/[\u4e00-\u9fff]/.test(s)) return s;
  const dict = [
    ["股四头肌", "Quads"], ["腘绳肌", "Hamstrings"], ["臀大肌爆发力", "Glute Power"], ["臀大肌", "Glutes"], ["臀中肌", "Glute Medius"], ["臀部", "Glutes"],
    ["胸大肌", "Chest"], ["上胸", "Upper Chest"], ["背阔肌", "Lats"], ["中背", "Mid-Back"], ["菱形肌", "Rhomboids"], ["斜方肌下束", "Lower Traps"], ["斜方肌", "Traps"],
    ["三角肌前束", "Front Delts"], ["三角肌中束", "Side Delts"], ["三角肌后束", "Rear Delts"], ["三角肌", "Delts"], ["肩袖肌群", "Rotator Cuff"], ["肩袖", "Rotator Cuff"],
    ["肱二头肌", "Biceps"], ["肱三头肌", "Triceps"], ["肱桡肌", "Brachioradialis"], ["肱肌", "Brachialis"], ["前锯肌", "Serratus"],
    ["前臂屈肌", "Forearm Flexors"], ["前臂伸肌", "Forearm Extensors"], ["前臂", "Forearms"], ["指深屈肌", "Finger Flexors"], ["指屈肌", "Finger Flexors"],
    ["A2/A4滑轮", "A2/A4 Pulleys"], ["滑轮", "Pulleys"], ["髌腱", "Patellar Tendon"], ["跟腱", "Achilles"], ["胫骨前肌", "Tibialis Anterior"],
    ["腓肠肌", "Gastrocnemius"], ["比目鱼肌", "Soleus"], ["小腿", "Calves"], ["内收肌", "Adductors"], ["髋屈肌", "Hip Flexors"], ["髂腰肌", "Hip Flexors"],
    ["髋关节灵活性", "Hip Mobility"], ["踝关节背屈", "Ankle Dorsiflexion"], ["胸椎旋转", "Thoracic Rotation"], ["竖脊肌", "Erectors"],
    ["腹斜肌", "Obliques"], ["核心抗旋", "Anti-Rotation Core"], ["核心", "Core"], ["代谢体能", "Metabolic Conditioning"], ["心肺有氧", "Aerobic Cardio"],
    ["心肺", "Cardio"], ["全身", "Full Body"], ["桡骨远端", "Distal Radius"], ["肱骨", "Humerus"], ["股骨颈", "Femoral Neck"], ["胫骨", "Tibia"], ["尺骨", "Ulna"]
  ];
  let out = s;
  dict.forEach(([zh, en]) => { if (out.includes(zh)) out = out.split(zh).join(en); });
  return /[\u4e00-\u9fff]/.test(out) ? patLabel(ex.pattern || "") : out;
}

function formatLoadLabelEn(ex, rawLabel) {
  if (!rawLabel || !isEn()) return rawLabel || "RPE 8";
  if (ex?.load_label_en) return ex.load_label_en;
  const pk = exEnPack(ex); if (pk?.lf) return pk.lf;
  if (!/[\u4e00-\u9fff]/.test(rawLabel)) return rawLabel;
  const sp = ex?.specialized || {};
  if (sp.bone) {
    if (sp.bone.box_height_cm) return `${sp.bone.box_height_cm}cm Box · Low Reps, High Freshness`;
    if (sp.bone.site === "upper") return `3–6kg Medball · 100% Explosive Intent`;
    return `Bodyweight · Low Reps, Max Elasticity`;
  }
  if (sp.tendon?.load_pct_mvc) return `${sp.tendon.load_pct_mvc}% MVC Heavy Isometric`;
  if (sp.climbing?.load_pct_mvc) return `${sp.climbing.load_pct_mvc}% MVC`;
  if (sp.cardio) return `${sp.cardio.zone} (${sp.cardio.hr_pct_low}–${sp.cardio.hr_pct_high}% HRmax)`;
  let out = rawLabel
    .replace(/箱高\s*/g, "Box ")
    .replace(/低次数高新鲜度/g, "Low Reps, High Freshness")
    .replace(/药球/g, "Medball")
    .replace(/无弹砸球/g, "Slam Ball")
    .replace(/全力下砸/g, "Max Intent Slam")
    .replace(/爆发速度/g, "Max Velocity")
    .replace(/高箱\/卧推凳/g, "Box / Bench")
    .replace(/自重/g, "Bodyweight");
  if (!/[\u4e00-\u9fff]/.test(out)) return out;
  return ex?.load_formula?.type === "bw" ? "Bodyweight" : "RPE 7.5–8.5";
}

function formatItemReps(repsStr) {
  if (!isEn() || !repsStr) return repsStr || "";
  if (MESO_NOTE_EN[repsStr]) return MESO_NOTE_EN[repsStr];
  let s = String(repsStr)
    .replace(/\(停1s\)/g, "(1s pause)")
    .replace(/\(维持\)/g, "(Maint.)")
    .replace(/\(微量给药\)/g, "(Micro-dose)")
    .replace(/\(纯自重\)/g, "(BW)")
    .replace(/\(慢离心\)/g, "(Slow Ecc)")
    .replace(/\(重启降阶\)/g, "(Re-Ramp)")
    .replace(/\(静卧呼吸\)/g, "(Supine Breath)")
    .replace(/\(留2-3次余力\)/g, "(2–3 RIR)")
    .replace(/(\d+(?:-\d+)?)\s*次\/侧/g, "$1/side")
    .replace(/(\d+(?:-\d+)?)\s*次/g, "$1 reps")
    .replace(/(\d+(?:-\d+)?)\s*秒\/侧/g, "$1s/side")
    .replace(/(\d+(?:-\d+)?)\s*秒/g, "$1s")
    .replace(/(\d+(?:-\d+)?)\s*分钟/g, "$1m")
    .replace(/(\d+)\s*分做\/(\d+)\s*分休/g, "$1m work/$2m rest")
    .replace(/(\d+)\s*轮\s*×\s*\((\d+)s拉\/(\d+)s休\)/g, "$1×($2s/$3s)")
    .replace(/(\d+)\s*跳\/侧/g, "$1 hops/side")
    .replace(/技术容量局/g, " Tech Volume")
    .replace(/技术抱石/g, " Tech Bouldering")
    .replace(/极限抱石/g, " Limit Bouldering")
    .replace(/城市轻松跑/g, " Easy City Run")
    .replace(/轻松慢跑\/快走/g, " Easy Jog/Walk")
    .replace(/可选\s*5m?\s*松解/g, "Optional 5m Mobility")
    .replace(/药球/g, " Medball")
    .replace(/高箱/g, " Box")
    .replace(/砸球/g, " Slam Ball")
    .replace(/倒走/g, " Reverse Sled")
    .replace(/热身/g, " Warm-up")
    .replace(/激活/g, " Primer")
    .replace(/肩袖/g, "Cuff ")
    .replace(/轻松跑/g, " Easy Run")
    .replace(/轻松排酸/g, " Easy Flush")
    .replace(/极速记忆/g, " Speed Reps")
    .replace(/温和缓慢/g, "Gentle")
    .replace(/极轻/g, "Very Light")
    .replace(/  +/g, " ")
    .trim();
  if (/[\u4e00-\u9fff]/.test(s)) s = DOM_I18N.toEn(s);
  return s;
}


const TERRAIN_MULT = { slab: 0.65, vertical: 1.0, overhang: 1.4 };

const MUSCLE_LANDMARKS = [
  { key: "chest",    label: "胸大肌 (Chest)",        mv: 4, mev: 8, mav: 14, mrv: 20, color: "#38bdf8" },
  { key: "back",     label: "背部/拉力 (Back+攀岩)", mv: 4, mev: 8, mav: 15, mrv: 22, color: "#10b981" },
  { key: "shoulder", label: "肩部与肩袖 (Delts)",    mv: 4, mev: 6, mav: 12, mrv: 20, color: "#a855f7" },
  { key: "quads",    label: "股四头肌 (Quads)",      mv: 3, mev: 6, mav: 11, mrv: 18, color: "#f59e0b" },
  { key: "post",     label: "腘绳肌与臀 (Hams/Glute)",mv: 3, mev: 6, mav: 11, mrv: 18, color: "#fb7185" },
  { key: "grip",     label: "手指与前臂 (Fingers)",  mv: 3, mev: 6, mav: 14, mrv: 22, color: "#22d3ee" },
  { key: "core",     label: "核心与抗旋 (Core)",     mv: 3, mev: 5, mav: 10, mrv: 16, color: "#34d399" }
];

const FOCUS_PRESETS = {
  vbt_focus:        { name: "VBT 绝对力量冲刺周期",      priorities: { vbt: 9, hypertrophy: 3, climbing: 4, atg: 4, tendon: 5, bone: 7, cardio: 4 } },
  hyp_focus:        { name: "纯增肌与攀岩平衡周期",      priorities: { vbt: 6, hypertrophy: 9, climbing: 5, atg: 4, tendon: 5, bone: 4, cardio: 4 } },
  climb_focus:      { name: "攀岩极限突破周期 (f6c+)",   priorities: { vbt: 5, hypertrophy: 2, climbing: 10, atg: 5, tendon: 6, bone: 4, cardio: 6 } },
  atg_tendon_focus: { name: "ATG 关节与肌腱深度重塑期",  priorities: { vbt: 3, hypertrophy: 3, climbing: 3, atg: 9, tendon: 10, bone: 3, cardio: 5 } },
  cardio_focus:     { name: "混合耐力 & VO2max 冲刺期",  priorities: { vbt: 5, hypertrophy: 4, climbing: 5, atg: 4, tendon: 4, bone: 6, cardio: 10 } }
};

let APP = {
  lang: studioStorage.getItem("apex_lang") || "zh",
  online: false,
  profile: {},
  exercises: [],
  exMap: {},
  schedules: {},
  mesocycle: null,
  draftMeso: null,
  activeWeekIdx: 0,
  logs: [],
  auto: { hrv: "green", vbt: "normal", pulley: 0, patellar: 0 },
  checked: {},
  telemetry: {},
  filterEq: "all",
  filterDom: "all",
  filterTier: "all",
  libLimit: 60,
  swapMode: "equiv",
  swapEqFilter: "all",
  analyticsSub: "planned",
  plannedWeekFilter: "avg",
  execWindowDays: 28,
  currentDrawerExId: null,
  drawerView: "rig3d",
  swapContext: null,
  telemContext: null,
  settleContext: null,
  activeDayCat: [null, null, null, null, null, null, null],
  recDash: {
    source: "draft",
    ab: "A",
    applyAuto: true,
    selectedDay: 0,
    visible: { cns: true, back: true, pulley: true, lower: true, push: true, glyco: true }
  }
};

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = (typeof APP !== "undefined" && APP.lang === "en" && typeof DOM_I18N !== "undefined") ? DOM_I18N.toEn(String(msg)) : msg;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2700);
}

/* =========================================================
   DATE HELPERS
   ========================================================= */
function isoDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function localStamp(d = new Date()) {
  return `${isoDate(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function addDays(isoStr, days) {
  const d = new Date(isoStr + "T00:00:00");
  d.setDate(d.getDate() + days);
  return isoDate(d);
}
function fmtMD(isoStr) { return isoStr ? isoStr.slice(5).replace("-", "/") : ""; }
function getNextMonday() {
  const d = new Date();
  const diff = (8 - d.getDay()) % 7 || 7;
  d.setDate(d.getDate() + diff);
  return isoDate(d);
}
function cloneBlueprint(bpKey = "hybrid_gold") {
  return JSON.parse(JSON.stringify(BLUEPRINT_PRESETS[bpKey].days));
}

/* =========================================================
   PRO-GRADE RTS STRESS INDEX + VBT VL% PENALTY + FOSTER sRPE ENGINE
   ========================================================= */
/* =========================================================
   SCHEMA v2 STANDARDIZED MUSCLE DICTIONARY, RUNTIME ADAPTER & AUTO-REGRESSION ENGINE (v4.9)
   Fully compatible with migrated data/exercises.json (schema_version: 2) AND legacy v1 JSON!
   ========================================================= */
function muscleV2Label(mk) { if (!mk) return ""; if (isEn()) return mk.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase()); return MUSCLE_V2_META[mk]?.zh || mk; }
const MUSCLE_V2_META = {
  chest:              { zh: "胸大肌",     rp: "chest" },
  upper_chest:        { zh: "上胸",       rp: "chest" },
  lats:               { zh: "背阔肌",     rp: "back" },
  mid_back:           { zh: "中背/菱形",  rp: "back" },
  traps:              { zh: "斜方肌",     rp: null },
  rear_delts:         { zh: "三角肌后束", rp: "shoulder" },
  front_delts:        { zh: "三角肌前束", rp: "shoulder" },
  side_delts:         { zh: "三角肌中束", rp: "shoulder" },
  rotator_cuff:       { zh: "肩袖肌群",   rp: "shoulder" },
  biceps:             { zh: "肱二头肌",   rp: null },
  brachioradialis:    { zh: "肱桡肌",     rp: "grip" },
  triceps:            { zh: "肱三头肌",   rp: null },
  forearms:           { zh: "前臂屈伸",   rp: "grip" },
  finger_flexors:     { zh: "指屈肌/滑轮",rp: "grip" },
  quads:              { zh: "股四头肌",   rp: "quads" },
  hamstrings:         { zh: "腘绳肌",     rp: "post" },
  glutes:             { zh: "臀大/臀中肌",rp: "post" },
  adductors:          { zh: "髋内收肌",   rp: "quads" },
  calves:             { zh: "腓肠肌",     rp: null },
  soleus:             { zh: "比目鱼肌",   rp: null },
  tibialis:           { zh: "胫骨前肌",   rp: null },
  hip_flexors:        { zh: "髂腰肌",     rp: "core" },
  erectors:           { zh: "竖脊肌",     rp: "post" },
  core:               { zh: "核心腹肌",   rp: "core" },
  obliques:           { zh: "腹斜肌抗旋", rp: "core" },
  cardiovascular:     { zh: "心肺系统",   rp: null },
  // Tendons & passive tissues
  patellar_tendon:    { zh: "髌腱",       rp: null },
  achilles_tendon:    { zh: "跟腱",       rp: null },
  a2_a4_pulleys:      { zh: "A2/A4滑轮",  rp: null },
  medial_epicondyle:  { zh: "肘内侧肌腱", rp: null },
  lateral_epicondyle: { zh: "肘外侧肌腱", rp: null },
  rotator_cuff_tendon:{ zh: "肩袖肌腱",   rp: null },
  lumbar_spine:       { zh: "腰椎轴向",   rp: null },
  distal_radius:      { zh: "桡骨远端(腕骨)", rp: null },
  humerus:            { zh: "肱骨(上臂骨)",   rp: null },
  femoral_neck:       { zh: "股骨颈",     rp: null },
  tibia:              { zh: "胫骨",       rp: null },
  calcaneus:          { zh: "跟骨",       rp: null }
};

// Built-in v5.1 upper-body osteogenic core exercises (auto-ensured even before re-running migrate_schema_v2.py!)
const BUILTIN_UPPER_BONE_EXERCISES = [
  {
    id: "sp_medball_chest_pass", tier: "core", schema_version: 2, equiv_group: "plyo_upper_bone",
    name: "药球爆发胸推 / 撞墙接抛", en_name: "Medicine Ball Chest Pass / Wall Rebound",
    equipment: "specialty", domains: ["bone", "vbt"], pattern: "上肢冲击",
    muscles: "胸大肌 / 肱三头肌 / 桡骨远端 / 肱骨", cns_load: "中", grip_load: "低", cold_conflict: false,
    load_formula: { type: "rpe", label: "3-5kg 药球 · 100% 爆发速度" },
    vbt_target: "高应变率出球 + 接球弹性缓冲 | 休90s", default_rx: "3组 × 5次 | 卧推/OHP主项前 PAP 激活",
    science: "Mechanostat 骨骼重塑具有严格局部特异性：药球撞墙接抛的减速冲击波直达桡骨远端与肱骨，不造成手腕90°过伸压迫 TFCC，兼作卧推前 PAP 激活。",
    cues: ["距墙 1.5–2 米站稳，持 3–5kg 药球于胸前，肘微收 45°", "全力爆发推射撞墙，追求最快离手速度", "接回弹球瞬间微屈肘吸收冲击波，手腕中立不折腕"],
    pitfalls: ["选球过重导致出球变慢失去高应变率", "接球时耸肩或手腕过度背伸硬顶"],
    svg_anim: "bench", timer: null, video_query: "medicine ball chest pass wall rebound plyometric form",
    muscles_v2: { primary: ["chest", "triceps"], secondary: ["front_delts", "core"], stabilizers: ["rotator_cuff"], tendons: ["distal_radius", "humerus"] },
    specialized: { bone: { site: "upper", target_bones: ["distal_radius", "humerus"], grf_bw: 1.5, contacts_per_set: 5, box_height_cm: 0, pap_primer: true, wrist_safe: true } },
    regression_ids: ["sp_medball_slam", "bw_pushup", "sp_band_ytwl"],
    recovery_interval_hours: { cns: 18, muscle: 18, tendon: 24 }
  },
  {
    id: "bw_incline_plyo_pushup", tier: "core", schema_version: 2, equiv_group: "plyo_upper_bone",
    name: "高箱/斜坡爆发推起缓冲 (护腕版)", en_name: "Incline Plyometric Push-Up (45-60cm Box)",
    equipment: "bodyweight", domains: ["bone", "vbt"], pattern: "上肢冲击",
    muscles: "胸大肌 / 肱三头肌 / 桡骨远端 / 尺骨", cns_load: "中", grip_load: "低", cold_conflict: false,
    load_formula: { type: "bw", pct: 0.0, label: "自重 · 45–60cm 高箱/卧推凳" },
    vbt_target: "小幅离箱 5–10cm + 弹性缓冲 | 严禁平地硬砸", default_rx: "3组 × 5次 | 休90s (上肢推日主项前)",
    science: "双手扶 45–60cm 高箱小幅度爆发离手着陆，产生 1.4–1.6×BW 高应变率上肢轴向微冲击强化桡骨远端，同时大幅减小腕背伸角保护 TFCC。",
    cues: ["扶稳 45–60cm 高箱或固定卧推凳，核心绷直", "爆发推起双手离箱 5–10cm（无需击掌）", "掌根顺势微屈肘弹性缓冲，肩胛稳定不耸肩"],
    pitfalls: ["平地击掌硬砸极易伤 TFCC 与腕屈肌腱", "核心松垮塌腰"],
    svg_anim: "bench", timer: null, video_query: "incline plyometric push up box upper body power form",
    muscles_v2: { primary: ["chest", "triceps"], secondary: ["front_delts", "core"], stabilizers: ["rotator_cuff"], tendons: ["distal_radius", "humerus"] },
    specialized: { bone: { site: "upper", target_bones: ["distal_radius", "humerus"], grf_bw: 1.6, contacts_per_set: 5, box_height_cm: 50, pap_primer: true, wrist_safe: true } },
    regression_ids: ["sp_medball_slam", "bw_pushup", "sp_band_ytwl"],
    recovery_interval_hours: { cns: 24, muscle: 24, tendon: 30 }
  },
  {
    id: "sp_medball_slam", tier: "core", schema_version: 2, equiv_group: "plyo_upper_bone",
    name: "双臂爆发药球砸地 (零腕冲击)", en_name: "Overhead Medicine Ball Slam",
    equipment: "specialty", domains: ["bone", "vbt"], pattern: "上肢冲击",
    muscles: "背阔肌 / 核心腹肌 / 肱骨 / 胸腰椎", cns_load: "低", grip_load: "低", cold_conflict: false,
    load_formula: { type: "rpe", label: "4-8kg 无弹砸球 · 全力下砸" },
    vbt_target: "纯向心爆发加速 · 零离心酸痛 · 零手腕冲击", default_rx: "3组 × 5-6次 | 休60-90s",
    science: "纯向心过头爆发加速驱动肱骨、肩胛带与胸腰椎承受高应变率负荷，同时零手腕着陆冲击与滑轮耗损，是腕部敏感或黄灯日最安全的上肢成骨平替。",
    cues: ["举球过头顶完全伸展胸椎", "核心与背阔肌瞬间爆发垂直砸地", "屈髋蹲起接球，每下重置呼吸"],
    pitfalls: ["仅靠手臂拍球未联动核心背阔", "使用高弹药球未避开面部"],
    svg_anim: "ohp", timer: null, video_query: "overhead medicine ball slam power exercise form",
    muscles_v2: { primary: ["lats", "core"], secondary: ["triceps", "front_delts"], stabilizers: ["erectors"], tendons: ["humerus", "lumbar_spine"] },
    specialized: { bone: { site: "upper", target_bones: ["humerus", "lumbar_spine"], grf_bw: 1.2, contacts_per_set: 5, box_height_cm: 0, pap_primer: true, wrist_safe: true } },
    regression_ids: ["bw_pushup", "sp_band_ytwl"],
    recovery_interval_hours: { cns: 16, muscle: 16, tendon: 16 }
  }
];

// Lightweight fallback regression map in case exercises.json has not yet been migrated by migrate_schema_v2.py
const FALLBACK_REGRESSIONS_V2 = {
  bb_back_squat:           ["mc_hack_squat", "mc_leg_press", "db_goblet_squat", "sp_atg_sled_reverse"],
  bb_front_squat:          ["db_goblet_squat", "mc_leg_press", "sp_atg_sled_reverse"],
  bb_zercher_squat:        ["db_goblet_squat", "mc_leg_press", "sp_atg_sled_reverse"],
  mc_hack_squat:           ["mc_leg_press", "db_goblet_squat", "sp_atg_sled_reverse"],
  db_bulgarian_split:      ["db_atg_split_squat", "sp_atg_poliquin_stepup", "sp_atg_sled_reverse"],
  db_atg_split_squat:      ["sp_atg_poliquin_stepup", "sp_atg_sled_reverse", "mc_patellar_iso"],
  bb_conv_deadlift:        ["bb_rdl", "db_bstance_rdl", "bb_hip_thrust", "mc_lying_leg_curl"],
  bb_sumo_deadlift:        ["bb_rdl", "db_bstance_rdl", "bb_hip_thrust"],
  bb_rdl:                  ["db_bstance_rdl", "bb_hip_thrust", "mc_lying_leg_curl"],
  bw_nordic_curl:          ["mc_lying_leg_curl", "mc_seated_leg_curl"],
  bb_pause_bench:          ["db_flat_press", "bb_floor_press", "bw_pushup"],
  bb_incline_bench:        ["db_incline_press", "cb_low_high_fly", "bw_pushup"],
  bw_dips:                 ["bw_pushup", "cb_high_low_fly"],
  bb_push_press:           ["bb_ohp", "db_single_arm_press", "sp_band_ytwl"],
  bb_ohp:                  ["db_single_arm_press", "db_lateral_raise", "sp_band_ytwl"],
  bw_one_arm_assist_pullup:["bw_weighted_pullup", "cb_half_kneel_pulldown", "bw_scapular_pullup"],
  bw_explosive_pullup:     ["bw_weighted_pullup", "cb_wide_pulldown", "bw_scapular_pullup"],
  bw_weighted_pullup:      ["cb_wide_pulldown", "cb_half_kneel_pulldown", "bw_scapular_pullup"],
  bb_pendlay_row:          ["mc_chest_supported_row", "db_one_arm_row", "cb_face_pull"],
  bb_landmine_row:         ["mc_chest_supported_row", "db_one_arm_row", "cb_face_pull"],
  sp_boulder_project:      ["sp_boulder_tech", "sp_boulder_arc", "sp_density_hang_40"],
  sp_boulder_4x4:          ["sp_boulder_tech", "sp_boulder_arc", "sp_density_hang_40"],
  sp_boulder_tech:         ["sp_boulder_arc", "sp_density_hang_40", "bw_lizard_rotation"],
  sp_max_hang_20mm:        ["sp_density_hang_40", "db_wrist_eccentric_ext", "sp_band_ytwl"],
  sp_repeaters_7_3:        ["sp_density_hang_40", "db_wrist_eccentric_flex"],
  sp_overcoming_iso_block: ["sp_density_hang_40", "db_pronation_supination"],
  bw_drop_jump:            ["sp_box_jump", "bw_pogo_hops", "mc_patellar_iso"],
  bw_multi_hops:           ["bw_pogo_hops", "bw_single_leg_balance", "mc_patellar_iso"],
  sp_box_jump:             ["bw_pogo_hops", "mc_patellar_iso"],
  bw_pogo_hops:            ["bw_eccentric_calf", "bw_tibialis_raise"],
  bw_incline_plyo_pushup:  ["sp_medball_slam", "bw_pushup", "sp_band_ytwl"],
  sp_medball_chest_pass:   ["sp_medball_slam", "bw_pushup", "sp_band_ytwl"],
  sp_medball_slam:         ["bw_pushup", "sp_band_ytwl"],
  db_farmers_walk:         ["db_suitcase_carry", "cb_pallof_press"],
  sp_c2_z5_sprint:         ["sp_c2_z4", "sp_zone2_bike", "sp_c2_light_recovery"],
  sp_c2_z5_4x4:            ["sp_c2_z4", "sp_zone2_bike", "sp_c2_light_recovery"],
  sp_c2_z4:                ["sp_zone2_bike", "sp_c2_light_recovery"],
  sp_zone2_run:            ["sp_zone2_bike", "sp_zone2_elliptical"]
};

const SchemaV2 = {
  // Ensure every loaded or newly created exercise has clean v2 metadata in memory (non-destructive)
  ensure(ex) {
    if (!ex || typeof ex !== "object") return ex;
    if (!ex.recovery_interval_hours) {
      const cns = ex.cns_load === "高" ? 48 : (ex.cns_load === "中" ? 28 : 14);
      const mus = (ex.cns_load === "高" || ex.pattern === "膝主导" || ex.pattern === "髋主导") ? 48 : (ex.cns_load === "中" ? 36 : 24);
      const ten = ex.grip_load === "高" ? 54 : (ex.cns_load === "高" ? 42 : 24);
      ex.recovery_interval_hours = { cns, muscle: mus, tendon: ten };
    }
    if (!Array.isArray(ex.regression_ids) || !ex.regression_ids.length) {
      if (FALLBACK_REGRESSIONS_V2[ex.id]) {
        ex.regression_ids = [...FALLBACK_REGRESSIONS_V2[ex.id]];
      } else if (!Array.isArray(ex.regression_ids)) {
        ex.regression_ids = [];
      }
    }
    return ex;
  },

  // Get valid existing regression targets for an exercise
  getRegressions(ex) {
    if (!ex) return [];
    const list = (Array.isArray(ex.regression_ids) && ex.regression_ids.length)
      ? ex.regression_ids
      : (FALLBACK_REGRESSIONS_V2[ex.id] || []);
    return list.filter(rid => rid && rid !== ex.id && APP.exMap[rid]);
  },

  // Context-aware regression target selector based on exact trigger (pulley / patellar / red / yellow)
  pickRegressionTarget(ex, context = {}) {
    const regs = this.getRegressions(ex);
    if (!regs.length) {
      // Ultimate clinical safety fallback if red/pulley/patellar triggers on a custom exercise without regression_ids
      if (context.pulley >= 3 && (ex.grip_load === "高" || (ex.id || "").includes("boulder") || ex.id === "sp_max_hang_20mm")) {
        return APP.exMap["sp_density_hang_40"] ? "sp_density_hang_40" : null;
      }
      if (context.patellar >= 2 && ((ex.domains || []).includes("bone") || ex.pattern === "膝主导")) {
        return APP.exMap["mc_patellar_iso"] ? "mc_patellar_iso" : null;
      }
      return null;
    }

    const { state, pulley = 0, patellar = 0 } = context;

    // 1) Pulley Stiffness >= 3: strictly avoid any high-grip or climbing wall target; prioritize 40% density hang / wrist rehab
    if (pulley >= 3 && (ex.grip_load === "高" || (ex.id || "").includes("boulder") || ex.id === "sp_max_hang_20mm")) {
      const safePulley = regs.find(rid => rid === "sp_density_hang_40")
        || regs.find(rid => {
          const t = APP.exMap[rid];
          return t && t.grip_load !== "高" && !rid.includes("boulder") && rid !== "sp_max_hang_20mm";
        });
      return safePulley || (APP.exMap["sp_density_hang_40"] ? "sp_density_hang_40" : regs[regs.length - 1]);
    }

    // 2) Patellar Pain >= 2: prioritize isometric patellar hold / reverse sled / low-impact non-plyo
    if (patellar >= 2 && ((ex.domains || []).includes("bone") || ex.pattern === "膝主导")) {
      const kneeSafe = regs.find(rid => ["mc_patellar_iso", "sp_atg_sled_reverse", "sp_box_jump"].includes(rid))
        || regs.find(rid => !(APP.exMap[rid]?.domains || []).includes("bone"));
      return kneeSafe || regs[regs.length - 1];
    }

    // 3) Red state: choose deepest (safest, lowest-CNS) target in the chain
    if (state === "red") {
      const lowCns = [...regs].reverse().find(rid => APP.exMap[rid]?.cns_load === "低");
      return lowCns || regs[regs.length - 1];
    }

    // 4) Yellow state: gentle 1-step regression (preserve movement pattern, drop CNS/impact)
    return regs[0];
  },

  // Evaluate whether an exercise item should be flagged under current autoregulation state
  evaluateAutoreg(ex, item, state, auto) {
    let adjSets = item.sets;
    let aborted = false;
    let severity = 0; // 0=ok, 1=yellow warn, 2=red abort
    let warnMsg = "";
    let reason = "";

    if (state === "yellow") {
      if (ex.cns_load === "高" && adjSets >= 3) {
        adjSets = Math.max(2, Math.round(adjSets * 0.6));
        severity = Math.max(severity, 1);
        warnMsg = "🟡 黄灯保重砍组：保留重量减少组数，或一键温和退阶";
        reason = "yellow_cns";
      }
      if (item.is_bone || (ex.domains || []).includes("bone")) {
        const isUpperBone = ex.specialized?.bone?.site === "upper" || ex.pattern === "上肢冲击";
        if (!isUpperBone && auto.patellar >= 2) {
          aborted = true; severity = 2;
          warnMsg = "🛑 膝痛≥2：已屏蔽下肢高冲击跳深，建议一键退阶为髌腱等长/低冲击";
          reason = "patellar";
        } else if (isUpperBone && ex.id !== "sp_medball_slam") {
          severity = Math.max(severity, 1);
          warnMsg = "🟡 黄灯：上肢冲击建议一键退阶为零腕冲击药球砸地";
          reason = "yellow_bone_upper";
        } else if (!isUpperBone) {
          severity = Math.max(severity, 1);
          warnMsg = "🟡 黄灯：降箱高至20cm或一键退阶为低冲击跳箱";
          reason = "yellow_bone";
        }
      }
      if (ex.id === "sp_boulder_project" || ex.id === "sp_boulder_4x4") {
        severity = Math.max(severity, 1);
        warnMsg = "🟡 黄灯：建议极限死磕一键退阶为技术容量局";
        reason = "yellow_climb";
      }
      if (auto.patellar >= 2 && ex.pattern === "膝主导" && ex.cns_load === "高") {
        severity = Math.max(severity, 1);
        warnMsg = "🟡 膝痛≥2：建议重深蹲一键退阶为低剪切/倒走雪橇";
        reason = "patellar";
      }
    } else if (state === "red") {
      if (ex.cns_load === "高" || item.is_bone || (ex.domains || []).includes("bone")
          || ex.id === "sp_boulder_project" || ex.id === "sp_boulder_4x4"
          || ex.id === "sp_max_hang_20mm" || (ex.specialized?.cardio?.zone === "Z5" || ex.specialized?.cardio?.zone === "Z4")) {
        aborted = true; severity = 2;
        warnMsg = "🔴 红灯熔断：今日停做高载项目，一键退阶为安全替代/修复项";
        reason = "red";
      }
    }
    if (auto.pulley >= 3 && (ex.grip_load === "高" || (ex.id || "").includes("boulder") || ex.id === "sp_max_hang_20mm" || ex.id === "sp_repeaters_7_3")) {
      aborted = true; severity = 2;
      warnMsg = "🔴 滑轮晨僵≥3：严禁高负荷抓握，一键退阶为 40% 踩地滑轮修复！";
      reason = "pulley";
    }

    const regTargetId = severity > 0 ? this.pickRegressionTarget(ex, { state, pulley: auto.pulley, patellar: auto.patellar }) : null;
    return { adjSets, aborted, severity, warnMsg, reason, regTargetId };
  },

  formatSpecializedTags(ex) {
    const sp = ex.specialized;
    if (!sp || typeof sp !== "object") return [];
    const tags = [];
    if (sp.vbt) {
      const v = sp.vbt;
      tags.push(isEn()
        ? `📡 VBT: MVT ${v.mvt_ms}m/s · Target ${v.target_mv_min}–${v.target_mv_max}m/s · VL≤${v.vl_cutoff_pct}%${v.axial_factor >= 1.0 ? ` · Axial ${v.axial_factor}×` : ""}`
        : `📡 VBT: MVT ${v.mvt_ms}m/s · 目标 ${v.target_mv_min}-${v.target_mv_max}m/s · VL≤${v.vl_cutoff_pct}%${v.axial_factor >= 1.0 ? ` · 轴向${v.axial_factor}×` : ""}`);
    }
    if (sp.climbing) {
      const c = sp.climbing;
      const parts = [];
      if (c.edge_mm) parts.push(`${c.edge_mm}mm`);
      if (c.grip_type) parts.push(c.grip_type);
      if (c.terrain_default) parts.push(t(`地形:${c.terrain_default}`, `Terrain: ${c.terrain_default}`));
      if (c.load_pct_mvc) parts.push(`${c.load_pct_mvc}% MVC`);
      if (c.pulley_load_factor !== undefined) parts.push(c.pulley_load_factor < 0 ? t("滑轮正向修复", "Pulley Remodel") : t(`滑轮系数${c.pulley_load_factor}×`, `Pulley ${c.pulley_load_factor}×`));
      tags.push(`🧗 ${t("攀岩", "Climb")}: ${parts.join(" · ")}`);
    }
    if (sp.tendon) {
      const td = sp.tendon;
      const parts = [muscleV2Label(td.target_tissue)];
      if (td.knee_angle_deg) parts.push(t(`${td.knee_angle_deg}°屈膝`, `${td.knee_angle_deg}° Knee`));
      if (td.hold_sec) parts.push(t(`等长${td.hold_sec}s`, `Iso ${td.hold_sec}s`));
      if (td.eccentric_sec) parts.push(t(`离心${td.eccentric_sec}s`, `Ecc ${td.eccentric_sec}s`));
      if (td.load_pct_mvc) parts.push(`${td.load_pct_mvc}% MVC`);
      tags.push(`🛡️ ${t("肌腱", "Tendon")}: ${parts.join(" · ")}`);
    }
    if (sp.bone) {
      const siteLbl = sp.bone.site === "upper" ? t("上肢", "Upper") : t("下肢", "Lower");
      const targetStr = (sp.bone.target_bones || []).map(k => muscleV2Label(k)).join(" / ");
      tags.push(isEn()
        ? `🦴 ${siteLbl} Osteogenic Impact: ${sp.bone.grf_bw}×BW · ${sp.bone.contacts_per_set} contacts/set${targetStr ? ` · Targets: ${targetStr}` : ""}`
        : `🦴 ${siteLbl}成骨冲击: ${sp.bone.grf_bw}×BW · ${sp.bone.contacts_per_set}次/组${targetStr ? ` · 靶点:${targetStr}` : ""}`);
    }
    if (sp.bone_compressive) {
      const targetStr = (sp.bone_compressive.target_bones || []).map(k => muscleV2Label(k)).join(" / ");
      const siteLbl = sp.bone_compressive.site === "upper" ? t("上肢", "Upper") : t("下肢", "Lower");
      tags.push(isEn()
        ? `🦴 Axial Osteogenic Load: ${siteLbl}${targetStr ? ` (${targetStr})` : ""}`
        : `🦴 高载轴向成骨: ${siteLbl}${targetStr ? ` (${targetStr})` : ""}`);
    }
    if (sp.cardio) {
      const cd = sp.cardio;
      tags.push(isEn()
        ? `❤️ Cardio ${cd.zone}: ${cd.hr_pct_low}–${cd.hr_pct_high}% HRmax${cd.damper ? ` · Damper ${cd.damper}` : ""}${cd.cadence_target ? ` · ${cd.cadence_target}` : ""}`
        : `❤️ 心肺 ${cd.zone}: ${cd.hr_pct_low}-${cd.hr_pct_high}%HRmax${cd.damper ? ` · 风阻${cd.damper}` : ""}${cd.cadence_target ? ` · ${cd.cadence_target}` : ""}`);
    }
    if (sp.atg) {
      tags.push(isEn()
        ? `🦵 ATG: ${sp.atg.kot_depth}${sp.atg.slant_board_deg ? ` · Slant ${sp.atg.slant_board_deg}°` : ""} · Pain Gate ≤${sp.atg.pain_gate_max}/10`
        : `🦵 ATG: ${sp.atg.kot_depth}${sp.atg.slant_board_deg ? ` · 斜板${sp.atg.slant_board_deg}°` : ""} · 痛感红线≤${sp.atg.pain_gate_max}/10`);
    }
    return tags;
  }
};

function computeRtsStress(ex, sets, reps, pct1rm, rpe, vloss) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const effRpe = clamp(Number(rpe) || 7.5, 5.0, 10.0);
  const effort = 1 / (1 + Math.exp(-(effRpe - 8.0) * 1.15));
  const effPct = clamp(Number(pct1rm) || 0.70, 0.40, 1.02);
  const intFactor = Math.pow(effPct, 2.2);
  const effVl = Number(vloss) || 14;
  const vlPenalty = effVl > 15 ? (1 + 0.032 * Math.pow(effVl - 15, 1.35)) : (effVl < 10 ? 0.86 : 1.0);

  // Special non-barbell modalities mapped onto comparable RTS scale
  const eid = ex.id || "";
  if (eid === "sp_boulder_project") return { central: 2.8, peripheral: 2.2 };
  if (eid === "sp_boulder_4x4") return { central: 2.1, peripheral: 2.6 };
  if (eid === "sp_boulder_tech") return { central: 1.1, peripheral: 1.3 };
  if (eid === "sp_boulder_arc") return { central: 0.4, peripheral: 0.9 };
  if (eid === "sp_c2_z5_4x4" || eid === "sp_c2_z5_sprint") return { central: 2.0, peripheral: 1.8 };
  if (eid === "sp_c2_z4") return { central: 1.6, peripheral: 1.6 };
  if (eid === "sp_zone2_bike" || eid === "sp_zone2_run" || eid === "sp_zone2_elliptical") return { central: 0.35, peripheral: 0.65 };
  if (["sp_nsdr", "sp_cryo_float", "sp_sauna_bemer_air", "sp_compex_recovery",
       "sp_pilates_reformer", "sp_band_ytwl", "bw_scapular_pullup", "sp_atg_sled_reverse",
       "bw_lizard_rotation", "bw_ankle_dorsiflexion", "bw_couch_stretch", "bw_90_90_hip", "sp_atg_pancake"].includes(eid)) {
    return { central: 0.05, peripheral: 0.15 };
  }

  // Calibrated biomechanical multiplier respecting actual cns_load (low-CNS rehab/isolation doesn't bloat Central Stress)
  const pat = ex.pattern || "";
  const cnsTier = ex.cns_load || "中";
  let compMult = 0.38;
  if (cnsTier === "低") {
    compMult = ["膝主导", "髋主导", "水平推", "垂直推", "水平拉", "垂直拉"].includes(pat) ? 0.14 : 0.08;
  } else if (cnsTier === "中") {
    compMult = ex.equipment === "barbell" ? 0.55 : 0.38;
  } else {
    if (ex.equipment === "barbell" && (pat === "膝主导" || pat === "髋主导")) compMult = 1.25;
    else if ((ex.equipment === "barbell" && (pat === "水平推" || pat === "垂直推")) || eid === "bw_weighted_pullup" || eid === "bw_explosive_pullup" || eid === "bw_drop_jump") compMult = 0.95;
    else if (eid === "sp_max_hang_20mm") compMult = 0.65;
    else compMult = 0.75;
  }

  const cs = sets * compMult * (0.22 + 0.95 * intFactor) * (0.45 + 0.95 * effort) * vlPenalty;
  const psBase = compMult >= 0.35 ? 1.0 : 0.65;
  const ps = sets * (0.28 + 0.85 * effort) * (0.70 + Math.min(15, reps || 8) * 0.028) * (effVl > 20 ? 1.18 : 1.0) * psBase;
  return { central: Math.round(cs * 100) / 100, peripheral: Math.round(ps * 100) / 100 };
}

// Unified EWMA ACWR Series (Williams et al., 2017) — used by BOTH Top KPI AND 28-Day Chart!
function computeEwmaSeries(allLogs, days = 28) {
  const today = new Date();
  const dayLoadMap = {};
  allLogs.forEach(l => {
    const ds = l.date || (l.saved_at || "").slice(0, 10);
    if (!ds) return;
    // Primary: Foster sRPE; Fallback for legacy v3 logs: cns_load * 8
    const load = Number(l.srpe_load) > 0 ? Number(l.srpe_load) : (Number(l.cns_load) || (Number(l.completed_count) || 4) * 5) * 8;
    dayLoadMap[ds] = (dayLoadMap[ds] || 0) + load;
  });

  // Warm up EWMA over 56 days so day-28 CTL is mathematically stabilized
  const lambdaA = 2 / (7 + 1);   // 0.25
  const lambdaC = 2 / (28 + 1);  // ~0.06897
  let atl = 0, ctl = 0;
  const full = [];
  for (let i = 55; i >= 0; i--) {
    const dt = new Date(); dt.setDate(today.getDate() - i);
    const ds = isoDate(dt);
    const load = dayLoadMap[ds] || 0;
    if (i === 55) { atl = load; ctl = load; }
    else {
      atl = atl + lambdaA * (load - atl);
      ctl = ctl + lambdaC * (load - ctl);
    }
    full.push({ date: ds, load: Math.round(load), atl: Math.round(atl), ctl: Math.round(ctl), tsb: Math.round(ctl - atl) });
  }
  const series = full.slice(-days);
  const last = series[series.length - 1] || { atl: 0, ctl: 0, tsb: 0 };
  const acwr = last.ctl >= 20 ? +(last.atl / last.ctl).toFixed(2) : 0;
  return { series, atl: last.atl, ctl: last.ctl, tsb: last.tsb, acwr, dayLoadMap };
}

/* =========================================================
   QUANTITATIVE DAY & WEEK AUDIT ENGINE (RTS CS/PS + AXIAL + sRPE + RP MUSCLE SETS)
   ========================================================= */
function analyzeItemContribution(ex, sets, repsStr = "", opts = {}) {
  const m = (ex.muscles || "") + " " + (ex.name || "");
  const pat = ex.pattern || "";
  const sp = ex.specialized || {};
  const terrainMult = TERRAIN_MULT[opts.terrain || sp.climbing?.terrain_default || "vertical"] || 1.0;
  const muscles = { chest: 0, back: 0, shoulder: 0, quads: 0, post: 0, grip: 0, core: 0 };

  // Special non-hypertrophy / climbing / rehab exact volume mapping (dynamically scaled by Climbing Grade!)
  const cgCur = ClimbGradeEngine.get().cur;
  if (ex.id === "sp_boulder_project") { muscles.back += 3.0 * terrainMult * cgCur.backMult; muscles.grip += 4.5 * terrainMult * cgCur.pulleyMult; muscles.core += 2.0 * terrainMult; }
  else if (ex.id === "sp_boulder_4x4") { muscles.back += 2.8 * terrainMult * cgCur.backMult; muscles.grip += 5.0 * terrainMult * cgCur.pulleyMult; muscles.core += 1.5 * terrainMult; }
  else if (ex.id === "sp_boulder_tech") { muscles.back += 2.2 * terrainMult * (0.5 + 0.5 * cgCur.backMult); muscles.grip += 3.5 * terrainMult * (0.5 + 0.5 * cgCur.pulleyMult); muscles.core += 1.4; }
  else if (ex.id === "sp_boulder_arc") { muscles.back += 1.0; muscles.grip += 2.0; }
  else if (ex.id === "sp_max_hang_20mm" || ex.id === "sp_repeaters_7_3" || ex.id === "sp_overcoming_iso_block") muscles.grip += sets;
  else if (ex.id === "sp_density_hang_40") muscles.grip += 1.0;
  else if (ex.id === "sp_pilates_reformer") muscles.core += 3;
  else if (["sp_band_ytwl", "bw_scapular_pullup", "sp_atg_sled_reverse", "mc_patellar_iso", "bw_tibialis_raise", "bw_eccentric_calf", "bw_kot_calf"].includes(ex.id)
           || ["灵活", "恢复", "康复", "能量系统", "上肢冲击", "全身冲击"].includes(pat)) {
    /* 拉伸/灵活/有氧/康复等长/骨密度PAP冲击不计入肌肥大有效组数，避免污染48h肌肥大与MRV红线 */
  }
  else if (ex.id === "db_ext_rotation") { muscles.shoulder += sets * 0.25; }
  else if (ex.muscles_v2 && Array.isArray(ex.muscles_v2.primary) && ex.muscles_v2.primary.length) {
    // Schema v2 Engine: RP Hypertrophy bucket accumulation (1st primary bucket=1.0x, 2nd primary bucket=0.45x, secondary=0.30x)
    const hitPrim = [];
    ex.muscles_v2.primary.forEach(mk => {
      const rp = MUSCLE_V2_META[mk]?.rp;
      if (rp && !hitPrim.includes(rp)) {
        hitPrim.push(rp);
        const w = hitPrim.length === 1
          ? ((pat === "肩胛稳定") ? 0.75 : (pat === "末端关节" && rp === "grip" ? 0.35 : 1.0))
          : 0.45;
        muscles[rp] += sets * w;
      }
    });
    const hitSec = new Set();
    (ex.muscles_v2.secondary || []).forEach(mk => {
      const rp = MUSCLE_V2_META[mk]?.rp;
      if (rp && !hitPrim.includes(rp) && !hitSec.has(rp)) {
        hitSec.add(rp);
        muscles[rp] += sets * 0.30;
      }
    });
  } else {
    // Legacy v1 fallback
    if (pat === "水平推") { if (m.includes("胸")) muscles.chest += sets; if (m.includes("三角肌")) muscles.shoulder += sets * 0.4; }
    else if (pat === "垂直推") { muscles.shoulder += sets; if (m.includes("上胸")) muscles.chest += sets * 0.35; }
    else if (pat === "垂直拉" || pat === "水平拉") { if (m.includes("背") || m.includes("斜方") || m.includes("菱形")) muscles.back += sets; if (ex.grip_load === "中" || ex.grip_load === "高") muscles.grip += sets * 0.4; }
    else if (pat === "肩胛稳定") { muscles.shoulder += sets * 0.75; if (m.includes("斜方")) muscles.back += sets * 0.3; }
    else if (pat === "膝主导") { muscles.quads += sets; if (m.includes("臀")) muscles.post += sets * 0.45; }
    else if (pat === "髋主导") { muscles.post += sets; if (m.includes("股四")) muscles.quads += sets * 0.3; }
    else if (pat === "核心抗旋" || pat === "核心抗侧屈") { muscles.core += sets; if (ex.grip_load === "高") muscles.grip += sets * 0.6; }
    else if (pat === "末端关节" && (m.includes("前臂") || m.includes("指") || m.includes("腕"))) muscles.grip += sets * 0.35;
  }

  // Exact RTS Stress computation from %1RM, RPE, and VBT velocity loss % (reads Schema v2 vl_cutoff_pct!)
  const f = ex.load_formula || {};
  const pct1rm = opts.pct1rm || (f.type === "pr" ? (f.pct || 0.80) + (opts.loadDelta || 0) : 0.70);
  const repNum = Number((String(repsStr).match(/(\d+)/) || [0, 8])[1]) || 8;
  const effVl = opts.vl || sp.vbt?.vl_cutoff_pct || 14;
  const rtsRaw = computeRtsStress(ex, sets, repNum, pct1rm, opts.rpe || 7.8, effVl);
  const isClimb = ex.id.includes("boulder");
  const rtsCentral = Math.round(rtsRaw.central * (isClimb ? terrainMult * cgCur.cnsMult : 1.0) * 100) / 100;
  const rtsPeripheral = Math.round(rtsRaw.peripheral * (isClimb ? terrainMult : 1.0) * 100) / 100;

  // Axial Spine Load (reads Schema v2 vbt.axial_factor directly when available!)
  const axial = sp.vbt?.axial_factor !== undefined
    ? Math.round(sets * sp.vbt.axial_factor * 3.8)
    : ((ex.equipment === "barbell" && (pat === "膝主导" || pat === "髋主导" || ex.id === "bb_ohp" || ex.id === "bb_push_press"))
      ? Math.round(sets * (pat === "膝主导" || pat === "髋主导" ? 5.0 : 2.5)) : 0);

  // Grip / Pulley Stress (reads Schema v2 climbing.pulley_load_factor directly!)
  let gripStress = ex.grip_load === "高" ? sets * 4.0 : (ex.grip_load === "中" ? sets * 1.8 : 0);
  if (sp.climbing?.pulley_load_factor !== undefined) {
    if (sp.climbing.pulley_load_factor < 0) gripStress = 0;
    else if (isClimb) gripStress = Math.round(14 * sp.climbing.pulley_load_factor * terrainMult);
    else gripStress = Math.round(sets * 3.2 * sp.climbing.pulley_load_factor);
  } else {
    if (ex.id === "sp_boulder_project") gripStress = 20 * terrainMult;
    else if (ex.id === "sp_boulder_tech") gripStress = 10 * terrainMult;
    else if (ex.id === "sp_max_hang_20mm") gripStress = sets * 3.8;
    else if (ex.grip_load === "强制助力带") gripStress = sets * 0.4;
  }

  // Bone Osteogenic Contacts split by Site-Specificity (Lower vs Upper!)
  let boneLowerContacts = 0, boneUpperContacts = 0;
  const isUpperBone = sp.bone?.site === "upper" || pat === "上肢冲击" || ["sp_medball_chest_pass", "bw_incline_plyo_pushup", "sp_medball_slam"].includes(ex.id);
  let rawBoneCnt = 0;
  if (sp.bone?.contacts_per_set) {
    rawBoneCnt = sets * sp.bone.contacts_per_set;
  } else if ((ex.domains || []).includes("bone")) {
    if (ex.id === "bw_drop_jump" || ex.id === "sp_box_jump") rawBoneCnt = sets * 4;
    else if (ex.id === "bw_multi_hops") rawBoneCnt = sets * 16;
    else if (ex.id === "bw_pogo_hops") rawBoneCnt = sets * 25;
    else if (ex.id === "sp_zone2_run") rawBoneCnt = 20;
    else if (isUpperBone) rawBoneCnt = sets * 5;
  }
  if (isUpperBone) boneUpperContacts = rawBoneCnt; else boneLowerContacts = rawBoneCnt;
  const boneContacts = boneLowerContacts + boneUpperContacts;

  // Cardio Duration (reads Schema v2 cardio.zone & work_min!)
  let z2Min = 0, hiMin = 0;
  if (sp.cardio?.zone) {
    const z = sp.cardio.zone;
    if (z === "Z4" || z === "Z5") hiMin = sp.cardio.work_min || 20;
    else if (z === "Z2" || z === "Z1") z2Min = repNum >= 10 ? repNum : (sp.cardio.work_min || 45);
  } else {
    if (ex.id === "sp_zone2_bike" || ex.id === "sp_zone2_run" || ex.id === "sp_zone2_elliptical") z2Min = repNum >= 15 ? repNum : 45;
    else if (ex.id === "sp_c2_light_recovery") z2Min = repNum >= 10 ? repNum : 20;
    else if (ex.id === "sp_c2_z4") hiMin = 24;
    else if (ex.id === "sp_c2_z5_4x4") hiMin = 16;
    else if (ex.id === "sp_c2_z5_sprint") hiMin = 10;
  }

  // Schema v2 Recovery Interval Hours
  const recHrs = ex.recovery_interval_hours || { cns: 28, muscle: 36, tendon: 24 };

  return { muscles, rtsCentral, rtsPeripheral, axial, gripStress, boneContacts, boneLowerContacts, boneUpperContacts, z2Min, hiMin, recHrs };
}

function auditDay(dayObj) {
  const res = {
    muscles: { chest: 0, back: 0, shoulder: 0, quads: 0, post: 0, grip: 0, core: 0 },
    rtsCentral: 0, rtsPeripheral: 0, axial: 0, gripStress: 0, boneContacts: 0, boneLowerContacts: 0, boneUpperContacts: 0, z2Min: 0, hiMin: 0,
    maxRecHrs: { cns: 0, muscle: 0, tendon: 0 },
    hasTendonWork: false, hasStrengthWork: false, hasClimbPeak: false, hasClimbAny: false,
    itemContribs: []
  };
  (dayObj.items || []).forEach(it => {
    const ex = APP.exMap[it.ex_id];
    if (!ex) return;
    const c = analyzeItemContribution(ex, it.sets || 1, it.reps || "", {
      loadDelta: it.load_delta || 0, rpe: it.rpe || 7.8, vl: it.vl || 14, terrain: it.terrain || "vertical"
    });
    Object.keys(res.muscles).forEach(k => res.muscles[k] += c.muscles[k]);
    res.rtsCentral += c.rtsCentral;
    res.rtsPeripheral += c.rtsPeripheral;
    res.axial += c.axial;
    res.gripStress += c.gripStress;
    res.boneContacts += c.boneContacts;
    res.boneLowerContacts += c.boneLowerContacts;
    res.boneUpperContacts += c.boneUpperContacts;
    res.z2Min += c.z2Min;
    res.hiMin += c.hiMin;
    if (c.recHrs) {
      res.maxRecHrs.cns = Math.max(res.maxRecHrs.cns, c.recHrs.cns || 0);
      res.maxRecHrs.muscle = Math.max(res.maxRecHrs.muscle, c.recHrs.muscle || 0);
      res.maxRecHrs.tendon = Math.max(res.maxRecHrs.tendon, c.recHrs.tendon || 0);
    }
    res.itemContribs.push({ id: ex.id, name: ex.name, cs: c.rtsCentral, ps: c.rtsPeripheral, muscles: c.muscles, sets: it.sets || 1 });
    if (ex.cold_conflict) res.hasStrengthWork = true;
    if (ex.id === "mc_patellar_iso" || ex.id === "sp_density_hang_40" || ex.id === "bw_eccentric_calf") res.hasTendonWork = true;
    if (ex.id === "sp_boulder_project" || ex.id === "sp_max_hang_20mm") res.hasClimbPeak = true;
    if (ex.id.includes("boulder") || ex.id.includes("hang")) res.hasClimbAny = true;
  });
  Object.keys(res.muscles).forEach(k => res.muscles[k] = Math.round(res.muscles[k] * 10) / 10);
  res.rtsCentral = Math.round(res.rtsCentral * 10) / 10;
  res.rtsPeripheral = Math.round(res.rtsPeripheral * 10) / 10;
  res.axial = Math.round(res.axial);
  res.gripStress = Math.round(res.gripStress);
  res.itemContribs.sort((a, b) => b.cs - a.cs);
  return res;
}

function auditWeek(weekObj) {
  const res = {
    muscles: { chest: 0, back: 0, shoulder: 0, quads: 0, post: 0, grip: 0, core: 0 },
    rtsCentral: 0, rtsPeripheral: 0, axial: 0, estSrpe: 0, gripStress: 0, boneContacts: 0, boneLowerContacts: 0, boneUpperContacts: 0, z2Min: 0, hiMin: 0,
    dayAudits: []
  };
  (weekObj.days || []).forEach(d => {
    const sum = summarizeDayModules(getSlotModules(d));
    res.estSrpe += Math.round((d.est_dur || sum.estDur) * (d.est_rpe || sum.estRpe));
    const da = auditDay(d);
    res.dayAudits.push(da);
    Object.keys(res.muscles).forEach(k => res.muscles[k] += da.muscles[k]);
    res.rtsCentral += da.rtsCentral;
    res.rtsPeripheral += da.rtsPeripheral;
    res.axial += da.axial;
    res.gripStress += da.gripStress;
    res.boneContacts += da.boneContacts;
    res.boneLowerContacts += da.boneLowerContacts;
    res.boneUpperContacts += da.boneUpperContacts;
    res.z2Min += da.z2Min;
    res.hiMin += da.hiMin;
  });
  Object.keys(res.muscles).forEach(k => res.muscles[k] = Math.round(res.muscles[k] * 10) / 10);
  res.rtsCentral = Math.round(res.rtsCentral * 10) / 10;
  res.rtsPeripheral = Math.round(res.rtsPeripheral * 10) / 10;
  res.rtsTotal = Math.round((res.rtsCentral + res.rtsPeripheral) * 10) / 10;
  res.axial = Math.round(res.axial);
  res.gripStress = Math.round(res.gripStress);
  return res;
}

/* =========================================================
   ADAPTIVE MESOCYCLE SYNTHESIS ENGINE (FREQUENCY-AWARE HYPERTROPHY + BLUEPRINT)
   ========================================================= */
/* =========================================================
   TRAVEL / ILLNESS DISRUPTION & DYNAMIC POST-INTERRUPTION RE-RAMP ENGINE (v4.8)
   Evidence-Based: MED (Minimum Effective Dose), Neck-Check Rule, Gradual Return-to-Play (GRTP)
   ========================================================= */
const TRAVEL_EQUIP_LABELS = {
  bodyweight: "🏨 酒店零器械自重",
  hotel_db: "🏋️ 酒店哑铃健身房",
  portable_climber: "🧗 便携指力块/弹力带"
};

const DisruptionEngine = {
  daysBetween(s, e) {
    if (!s || !e) return 1;
    const ms = new Date(e + "T00:00:00") - new Date(s + "T00:00:00");
    return Math.max(1, Math.round(ms / 86400000) + 1);
  },

  normalize(dis) {
    if (!dis) return null;
    const type = dis.type === "illness" ? "illness" : "travel";
    const severity = type === "illness" ? (dis.severity === "below_neck" ? "below_neck" : "above_neck") : null;
    // Neck-Check Safety Guard: below_neck / fever ALWAYS forces complete stop!
    const mode = (type === "illness" && severity === "below_neck") ? "stop" : (dis.mode === "stop" ? "stop" : "minimal");
    const equipment = type === "travel" ? (TRAVEL_EQUIP_LABELS[dis.equipment] ? dis.equipment : "bodyweight") : null;
    const strategy = dis.strategy === "re_ramp_keep_end" ? "re_ramp_keep_end" : "shift_extend";
    const start_date = dis.start_date;
    const end_date = dis.end_date >= dis.start_date ? dis.end_date : dis.start_date;
    return {
      id: dis.id || ("dis_" + Date.now() + "_" + Math.floor(Math.random() * 1000)),
      type, severity, mode, equipment, strategy, start_date, end_date,
      note: (dis.note || "").trim()
    };
  },

  // Compute exact physiological detraining score, re-ramp stages, and cycle extension weeks
  analyze(rawDis) {
    const dis = this.normalize(rawDis);
    const durDays = this.daysBetween(dis.start_date, dis.end_date);
    let perDayCost = 1.0;
    if (dis.type === "travel") perDayCost = dis.mode === "minimal" ? 0.42 : 1.0;
    else perDayCost = dis.severity === "below_neck" ? 2.0 : (dis.mode === "minimal" ? 1.15 : 1.35);
    const detrainScore = Math.round(durDays * perDayCost * 10) / 10;

    // Build evidence-based GRTP (Gradual Return-to-Play) stages right after dis.end_date
    let stages = [];
    let summaryText = "";
    let extendWeeks = 0;

    if (detrainScore <= 3.5) {
      // Short travel or minimal-training trip: 3-day neural primer
      stages = [
        { name: "快速唤醒 (Primer)", days: 3, volMult: 0.78, loadDelta: -0.04, dropHiit: false, dropPeakClimb: false, dropPlyo: true, note: "重启前3天：保强度微降组数与4%重量，唤醒神经募集后无缝衔接原波浪" }
      ];
      summaryText = `短时中断（失训指数 ${detrainScore}）：停练期起到了温和被动减载效果，归来后仅需 3 天快速唤醒（78%量 / -4%重），随后无缝回归主训波浪。`;
      extendWeeks = dis.strategy === "shift_extend" && durDays >= 4 ? 1 : 0;
    } else if (detrainScore <= 8.0) {
      // Medium travel (5-8d stop) or mild illness (3-6d): 7-day 2-step Re-Intro Week
      stages = [
        { name: "重启 Stage 1 (神经/肌腱适应)", days: 3, volMult: 0.65, loadDelta: -0.075, dropHiit: true, dropPeakClimb: true, dropPlyo: true, note: "回归前3天：65%容量 / -7.5%重量，高强心肺降为Z2，巅峰抱石降为技术局" },
        { name: "重启 Stage 2 (强度回升)", days: 4, volMult: 0.82, loadDelta: -0.04, dropHiit: false, dropPeakClimb: false, dropPlyo: false, note: "第4–7天：恢复至82%容量 / -4%重量，严控VBT掉速 ≤15%" }
      ];
      summaryText = `中度中断（失训指数 ${detrainScore}）：自动插入 7 天两阶梯重启过渡（前3天 65%量/-7.5%重 → 后4天 82%量/-4%重），防重返期 ACWR 飙升拉伤；并智能避开紧邻的冗余减载周。`;
      extendWeeks = dis.strategy === "shift_extend" ? Math.max(1, Math.round(durDays / 6)) : 0;
    } else {
      // Long travel (>8d) or fever/systemic illness (>=5d): 14-day full GRTP 2-week ramp!
      stages = [
        { name: "GRTP Stage 1 (免疫/基础重建周)", days: 7, volMult: 0.58, loadDelta: -0.10, dropHiit: true, dropPeakClimb: true, dropPlyo: true, note: "回归第1周：58%容量 / -10%重量，屏蔽Z4/Z5(改Z2)与跳深，巅峰抱石降为技术局" },
        { name: "GRTP Stage 2 (容量爬坡过渡周)", days: 7, volMult: 0.84, loadDelta: -0.04, dropHiit: false, dropPeakClimb: false, dropPlyo: false, note: "回归第2周：84%容量 / -4%重量，逐步恢复正常强度与攀岩负荷" }
      ];
      summaryText = `深度中断（失训指数 ${detrainScore}）：启动 14 天双周 GRTP 渐进重返协议（第1周 58%量/-10%重全防线保护 → 第2周 84%量/-4%重爬坡），确保 ACWR 平稳爬升不超 1.3 红线。`;
      extendWeeks = dis.strategy === "shift_extend" ? Math.min(3, Math.max(1, Math.ceil((durDays + 4) / 7))) : 0;
    }

    const totalRampDays = stages.reduce((s, st) => s + st.days, 0);
    return { dis, durDays, detrainScore, stages, totalRampDays, extendWeeks, summaryText };
  },

  // Build recommended exercises for a single Travel or Illness day (using verified core ex_ids!)
  buildDisruptionDay(dis, dayOffsetInEvent) {
    const isEven = dayOffsetInEvent % 2 === 0;
    if (dis.type === "travel") {
      if (dis.mode === "stop") {
        return {
          title: "✈️ 旅游停练 · 旅途被动减载",
          tag: "TRAVEL REST",
          est_dur: 20, est_rpe: 2.0,
          recovery: "🧘 NSDR 倒时差恢复 + 旅途多步行补电解质",
          dis_kind: "travel",
          dis_banner: `✈️ 旅游停练（第 ${dayOffsetInEvent + 1} 天）：0 负荷完全放松，起到了天然超量减载作用，无需焦虑掉肌肉（肌力需停练 >10–14 天才开始下降）。`,
          items: [
            { ex_id: "sp_nsdr", sets: 1, reps: "15-20分钟", rpe: 2, note: "旅途倒时差/消除赶路交感疲劳" },
            { ex_id: isEven ? "bw_90_90_hip" : "bw_ankle_dorsiflexion", sets: 2, reps: "可选 5 分钟松解", rpe: 2.5, note: "长时间乘机/坐车后缓解髋踝僵硬（可跳过）" }
          ]
        };
      }
      // Travel minimal (MED - alternating micro-workout & light mobility/walk day so trip isn't disrupted!)
      if (!isEven) {
        return {
          title: "✈️ 旅游少练 · 隔日轻松恢复日",
          tag: "TRAVEL EASY",
          est_dur: 15, est_rpe: 2.5,
          recovery: "🌀 旅途步行观光 + 睡前髋胸拉伸",
          dis_kind: "travel",
          dis_banner: `✈️ 旅游少练（第 ${dayOffsetInEvent + 1} 天 · 轻活动日）：隔日安排 1 次 20-30m MED 极简保底练，今天专心游玩，睡前花 10 分钟松解关节即可。`,
          items: [
            { ex_id: "bw_lizard_rotation", sets: 2, reps: "6次/侧", rpe: 4, note: "缓解长途步行/乘车后下背与髋屈肌紧张" },
            { ex_id: "sp_nsdr", sets: 1, reps: "15分钟", rpe: 2, note: "保持睡眠质量与次日活力" }
          ]
        };
      }
      const sessionAB = Math.floor(dayOffsetInEvent / 2) % 2 === 0 ? "A" : "B";
      if (dis.equipment === "hotel_db") {
        return {
          title: `✈️ 旅游少练 · 酒店哑铃极简MED (${sessionAB})`,
          tag: "TRAVEL MED",
          est_dur: 30, est_rpe: 6.5,
          recovery: "🌀 拉伸 + 高蛋白餐饮 + 电解质",
          dis_kind: "travel",
          dis_banner: `✈️ 旅游少练推荐（酒店哑铃房 · 仅需 25–30 分钟）：高效率最小有效剂量（MED），保住 95%+ 神经募集与肌量且几乎零延迟酸痛。`,
          items: sessionAB === "A" ? [
            { ex_id: "bw_pogo_hops", sets: 2, reps: "25秒", rpe: 5.5, is_bone: true, note: "维持跟腱弹性刚性与成骨微冲击" },
            { ex_id: "db_goblet_squat", sets: 2, reps: "8-10次", rpe: 7.5, note: "RPE 7.5 不力竭 · 维持下肢神经记忆" },
            { ex_id: "db_bstance_rdl", sets: 2, reps: "8次/侧", rpe: 7.5, note: "保后侧链张力" },
            { ex_id: "db_flat_press", sets: 2, reps: "8-10次", rpe: 7.5, note: "维持上肢水平推力" },
            { ex_id: "db_one_arm_row", sets: 2, reps: "8-10次/侧", rpe: 7.5, note: "维持背部拉力底线" }
          ] : [
            { ex_id: "db_single_arm_press", sets: 2, reps: "8次/侧", rpe: 7.5, note: "垂直推+核心抗侧屈二合一" },
            { ex_id: "db_lateral_raise", sets: 2, reps: "12-15次", rpe: 8, note: "三角肌中束快速充血" },
            { ex_id: "db_hammer_curl", sets: 2, reps: "10次", rpe: 7.5, note: "维持肱桡肌与肘部韧性" },
            { ex_id: "sp_zone2_bike", sets: 1, reps: "25-30分钟 Zone 2", rpe: 4.5, note: "酒店单车/椭圆机维持血浆容量与线粒体" }
          ]
        };
      } else if (dis.equipment === "portable_climber") {
        return {
          title: `✈️ 旅游少练 · 攀岩便携保指力 (${sessionAB})`,
          tag: "TRAVEL CLIMB",
          est_dur: 25, est_rpe: 6.0,
          recovery: "🩹 40%滑轮营养泵 + 弹力带肩袖",
          dis_kind: "travel",
          dis_banner: `✈️ 旅游少练推荐（便携指力块/弹力带 · 25 分钟）：专注锁住 A2/A4 滑轮刚性、指屈肌神经募集与 ATG 膝踝韧性，旅途归来上墙不掉档。`,
          items: sessionAB === "A" ? [
            { ex_id: "sp_density_hang_40", sets: 1, reps: "8轮 × (10s拉/50s休)", rpe: 4.5, note: "便携指力块/门框 40–55% 拉力，保滑轮刚性零伤病风险" },
            { ex_id: "sp_band_ytwl", sets: 2, reps: "15次", rpe: 5.5, note: "弹力带肩袖稳定性维持" },
            { ex_id: "bw_pushup", sets: 3, reps: "12-15次 (RPE 7.5)", rpe: 7.5, note: "拮抗推力保底" },
            { ex_id: "bw_copenhagen", sets: 2, reps: "20秒/侧", rpe: 6.5, note: "核心与内收肌张力维持" }
          ] : [
            { ex_id: "bw_pogo_hops", sets: 2, reps: "25秒", rpe: 5.5, is_bone: true, note: "跟腱刚性与骨密度微刺激" },
            { ex_id: "bw_tibialis_raise", sets: 2, reps: "20次", rpe: 6.5, note: "靠墙勾脚保膝前减震防线" },
            { ex_id: "sp_zone2_run", sets: 1, reps: "30分钟城市轻松跑", rpe: 4.5, note: "顺便打卡目的地风景，全程鼻呼吸" },
            { ex_id: "bw_couch_stretch", sets: 2, reps: "45秒/侧", rpe: 4.5, note: "旅途开髋" }
          ]
        };
      } else {
        // Default: Pure Hotel Room Bodyweight
        return {
          title: `✈️ 旅游少练 · 房间零器械MED (${sessionAB})`,
          tag: "TRAVEL BW",
          est_dur: 22, est_rpe: 6.0,
          recovery: "🌀 旅途拉伸 + 充足睡眠与补水",
          dis_kind: "travel",
          dis_banner: `✈️ 旅游少练推荐（纯房间零器械 · 20 分钟）：利用酒店床沿/墙面完成极简全身唤醒与肌腱保底，零门槛不耽误行程。`,
          items: sessionAB === "A" ? [
            { ex_id: "bw_pogo_hops", sets: 2, reps: "25秒", rpe: 5.5, is_bone: true, note: "原地弹性小跳保跟腱刚性" },
            { ex_id: "db_atg_split_squat", sets: 2, reps: "10次/侧 (纯自重)", rpe: 6.5, note: "脚垫枕头/台阶做纯自重 ATG 全屈膝分腿蹲" },
            { ex_id: "bw_eccentric_calf", sets: 2, reps: "10次/侧 (慢离心)", rpe: 6.5, note: "台阶/门槛保跟腱胶原" },
            { ex_id: "bw_copenhagen", sets: 2, reps: "20秒/侧", rpe: 6.5, note: "床沿/椅子即可完成，保髋内收与核心" },
            { ex_id: "bw_lizard_rotation", sets: 2, reps: "6次/侧", rpe: 4.5, note: "胸椎开髋松解" }
          ] : [
            { ex_id: "bw_pushup", sets: 3, reps: "RPE 7.5 (留2-3次余力)", rpe: 7.5, note: "慢离心俯卧撑+前锯肌前引" },
            { ex_id: "bw_single_leg_balance", sets: 2, reps: "45秒/侧", rpe: 4.5, note: "赤脚单腿平衡激活足底与臀中肌" },
            { ex_id: "sp_zone2_run", sets: 1, reps: "30分钟轻松慢跑/快走", rpe: 4.5, note: "轻松探索目的地，鼻呼吸维持有氧基底" },
            { ex_id: "bw_90_90_hip", sets: 2, reps: "10次", rpe: 3.5, note: "睡前髋关节灵活性" }
          ]
        };
      }
    }

    // Illness mode (Neck-Check Rule!)
    if (dis.severity === "below_neck" || dis.mode === "stop") {
      const isSevere = dis.severity === "below_neck";
      return {
        title: isSevere ? "🤒 病休停练 · 医学红线完全静养" : "🤒 病休停练 · 免疫优先静养",
        tag: "SICK REST",
        est_dur: 15, est_rpe: 1.5,
        recovery: "🛌 绝对静养 + 补充电解质/温水 + 睡眠优先 (严禁带病硬练)",
        dis_kind: "illness",
        dis_banner: isSevere
          ? `🛑 医学红线强制停练（颈部以下症状/发烧 · 第 ${dayOffsetInEvent + 1} 天）：严禁任何力量、有氧或攀岩（防止心肌炎及免疫系统崩溃）。务必待退烧且静息心率/HRV 恢复基线满 48h 后再进入下方重启阶梯；如持续发热或胸痛请及时就医。`
          : `🤒 生病完全停练（第 ${dayOffsetInEvent + 1} 天）：将 100% 能量让渡给免疫系统，缩短病程就是最快恢复训练的方式。`,
        items: [
          { ex_id: "sp_nsdr", sets: 1, reps: "20分钟 (静卧呼吸)", rpe: 1.5, note: "下调交感神经与皮质醇，加速免疫修复；若极度疲惫直接睡觉" }
        ]
      };
    }

    // Above-neck mild illness + minimal mode: ONLY ultra-light parasympathetic mobility (RPE <= 3.5, <= 20m)
    return {
      title: "🤒 轻症微动 · 颈部以上副交感舒缓",
      tag: "MILD MOBILITY",
      est_dur: 18, est_rpe: 3.0,
      recovery: "🧘 NSDR + 温水电解质 + 早睡 (若RHR升高或胸闷立即停练)",
      dis_kind: "illness",
      dis_banner: `🟡 颈部以上轻症·极轻度活动（第 ${dayOffsetInEvent + 1} 天）：遵循 Neck-Check 法则，仅允许 RPE ≤ 3.5、心率 < 60% HRmax 的温和关节松解与呼吸，严禁大重量、HIIT 或力竭（防止免疫开窗加重病情）。若出现发烧/咳嗽/乏力请立刻切为「完全停练」。`,
      items: [
        { ex_id: "sp_nsdr", sets: 1, reps: "15分钟", rpe: 2.0, note: "缓慢鼻呼气放松神经" },
        { ex_id: isEven ? "bw_90_90_hip" : "bw_lizard_rotation", sets: 2, reps: "温和缓慢 6-8次", rpe: 3.0, note: "不憋气、不出大汗，仅维持关节润滑" },
        { ex_id: isEven ? "bw_ankle_dorsiflexion" : "sp_band_ytwl", sets: 2, reps: "极轻 10-12次", rpe: 3.0, note: "促进肩踝微循环" }
      ]
    };
  },

  // Apply a Post-Disruption Re-Ramp stage dynamically onto a normal synthesized day!
  applyRampToDay(dayObj, stage, dayInStage, dis) {
    const newItems = [];
    (dayObj.items || []).forEach(it => {
      const ex = APP.exMap[it.ex_id];
      // Stage 1 protective downgrades:
      if (stage.dropPlyo && (it.is_bone || ["bw_drop_jump", "bw_multi_hops", "sp_max_hang_20mm"].includes(it.ex_id))) {
        return; // skip high impact / 90% max hang during Stage 1 re-entry
      }
      if (stage.dropHiit && ["sp_c2_z4", "sp_c2_z5_4x4", "sp_c2_z5_sprint"].includes(it.ex_id)) {
        newItems.push({
          ex_id: "sp_zone2_bike", sets: 1, reps: "30分钟 Zone 2 (重启降阶)", rpe: 4.5,
          note: `🔄 ${stage.name}：高强间歇暂降为 Zone 2 温和唤醒心肺`
        });
        return;
      }
      if (stage.dropPeakClimb && it.ex_id === "sp_boulder_project") {
        newItems.push({
          ex_id: "sp_boulder_tech", sets: 1, reps: "50分钟技术抱石 (重启降阶)", rpe: 6.0, terrain: "vertical",
          note: `🔄 ${stage.name}：暂缓极限死磕，优先恢复脚法与滑轮耐受度`
        });
        return;
      }

      const scaledSets = (it.sets || 1) >= 2 ? Math.max(1, Math.round(it.sets * stage.volMult)) : it.sets;
      const isBarbellOrPrimary = it.is_primary || (ex && (ex.equipment === "barbell" || ex.id === "bw_weighted_pullup"));
      const adjDelta = isBarbellOrPrimary ? Math.round(((it.load_delta || 0) + stage.loadDelta) * 1000) / 1000 : (it.load_delta || 0);
      newItems.push({
        ...it,
        sets: scaledSets,
        load_delta: adjDelta,
        rpe: Math.max(4, Math.round(((it.rpe || 7.5) - (stage.volMult < 0.7 ? 1.0 : 0.5)) * 10) / 10),
        vl: Math.min(it.vl || 14, 12),
        note: `🔄 ${stage.name} (${Math.round(stage.volMult * 100)}%量${isBarbellOrPrimary ? ` / ${Math.round(stage.loadDelta * 100)}%重` : ""})${it.note ? " · " + it.note : ""}`
      });
    });

    // If all items were filtered out (e.g. a day that only had HIIT/Max Hang), ensure safe fallback
    if (!newItems.length) {
      newItems.push({ ex_id: "sp_zone2_bike", sets: 1, reps: "30分钟 Zone 2", rpe: 4.5, note: "重启期温和有氧唤醒" });
    }

    const srcIcon = dis.type === "illness" ? "🤒病愈" : "✈️旅后";
    return {
      ...dayObj,
      title: `🔄 ${srcIcon}重启 · ${dayObj.title}`,
      tag: `RE-RAMP ${Math.round(stage.volMult * 100)}%`,
      est_dur: Math.round((dayObj.est_dur || 55) * Math.max(0.65, stage.volMult)),
      est_rpe: Math.max(4.0, Math.round(((dayObj.est_rpe || 7.5) - 1.0) * 10) / 10),
      dis_kind: "ramp",
      dis_banner: `🔄 ${srcIcon}动态重启「${stage.name}」：容量自动调至 ${Math.round(stage.volMult * 100)}%，主项重量 ${Math.round(stage.loadDelta * 100)}% 1RM。${stage.note}。`,
      items: newItems
    };
  },

  // Compute date-level overlay map for ALL disruptions in a mesocycle!
  buildDateMap(disruptions) {
    const map = {}; // dateStr -> { kind: "disruption"|"ramp", dis, dayOffset?, stage?, dayInStage?, analysis }
    const list = (disruptions || []).map(d => this.normalize(d)).filter(Boolean)
      .sort((a, b) => a.start_date.localeCompare(b.start_date));

    let totalExtendWeeks = 0;
    const analyses = [];
    list.forEach(dis => {
      const an = this.analyze(dis);
      analyses.push(an);
      totalExtendWeeks += an.extendWeeks;

      // Mark disruption days (highest priority over any earlier ramp)
      for (let i = 0; i < an.durDays; i++) {
        const ds = addDays(dis.start_date, i);
        map[ds] = { kind: "disruption", dis, dayOffset: i, analysis: an };
      }
      // Mark subsequent re-ramp days (don't overwrite another disruption!)
      let cursor = 1;
      an.stages.forEach(st => {
        for (let k = 0; k < st.days; k++) {
          const ds = addDays(dis.end_date, cursor++);
          if (!map[ds] || map[ds].kind !== "disruption") {
            map[ds] = { kind: "ramp", dis, stage: st, dayInStage: k, analysis: an };
          }
        }
      });
    });
    return { map, totalExtendWeeks, analyses, list };
  }
};

const MesoEngine = {
  defaultConfig() {
    const start = getNextMonday();
    return {
      meso_id: "meso_" + Date.now(),
      name: "VBT 绝对力量冲刺周期",
      start_date: start,
      end_date: addDays(start, 41),
      budget_cap: 38,
      include_deload: true,
      priorities: { vbt: 9, hypertrophy: 3, climbing: 4, atg: 4, tendon: 5, bone: 7, cardio: 4 },
      blueprint: cloneBlueprint("hybrid_gold"),
      disruptions: [],
      weeks: []
    };
  },

  computeWeeksCount(startStr, endStr) {
    if (!startStr || !endStr) return 6;
    const ms = new Date(endStr + "T00:00:00") - new Date(startStr + "T00:00:00");
    return Math.max(2, Math.min(12, Math.ceil(Math.max(7, Math.round(ms / 86400000) + 1) / 7)));
  },

  computeBudget(prios) {
    let raw = 0, weighted = 0;
    DOMAIN_META.forEach(d => {
      const v = Math.max(1, Math.min(10, Number(prios[d.key] || 1)));
      raw += v;
      weighted += v * d.cnsWeight;
    });
    return { raw, weighted: Math.round(weighted * 10) / 10 };
  },

  levelTag(val) {
    if (val <= 2) return { text: "最低维持 (MV)", color: "#64748b" };
    if (val <= 4) return { text: "次要维持 (MEV)", color: "#38bdf8" };
    if (val <= 7) return { text: "主力发展 (MAV)", color: "#10b981" };
    return { text: "最高专项冲刺 (MRV)", color: "#f59e0b" };
  },

  formatRecoveryText(recIds) {
    if (!recIds || !recIds.length) return "基础拉伸与营养补充";
    const map = Object.fromEntries(RECOVERY_MODALITIES.map(r => [r.id, r.label]));
    return recIds.map(id => map[id] || id).join(" + ");
  },

  // Synthesize items for a single atomic module (clean separation of concerns!)
  buildModuleItems(modKey, ctx, freqMeta) {
    const { p, ab, isDeload, volMult, intDelta, vbtCutoff, vbtSets, vbtReps, vbtDelta, plannedVl, plannedRpe, scaleSets } = ctx;
    const { lowerCount, lowerOcc, pushCount, pullCount, upperCombCount, upperCombOcc, fullBodyOcc, climbPeakOcc, adjHasPush, climbDays } = freqMeta;
    const items = [];
    const z2Min = isDeload ? 35 : Math.min(60, 30 + p.cardio * 3);
    const targetChestWk = isDeload ? 5 : Math.round(4 + (p.hypertrophy - 1) * 1.35);
    let targetBackDirectWk = isDeload ? 4 : Math.round(4 + (p.hypertrophy - 1) * 0.9);
    if (!isDeload && (climbDays || 0) >= 2) targetBackDirectWk = Math.max(4, targetBackDirectWk - 2);
    const perPushSessionChest = Math.min(11, Math.max(4, Math.round(targetChestWk / Math.max(1, pushCount))));
    const perPullSessionBack = Math.min(9, Math.max(4, Math.round(targetBackDirectWk / Math.max(1, pullCount))));
    const auxScale = lowerCount >= 2 ? 0.65 : 1.0;

    if (modKey === "lower_ab" || modKey === "lower_squat" || modKey === "lower_hinge") {
      const effFocus = modKey === "lower_squat" ? "squat"
        : (modKey === "lower_hinge" ? "deadlift"
        : (lowerCount >= 2 ? ((ab === "A" ? lowerOcc : lowerOcc + 1) % 2 === 0 ? "squat" : "deadlift") : (ab === "A" ? "squat" : "deadlift")));
      const mainLowerSets = (!isDeload && lowerCount === 1) ? Math.max(3, vbtSets) : vbtSets;
      if (effFocus === "squat") {
        items.push({ ex_id: "bb_back_squat", order: 20, sets: mainLowerSets, reps: vbtReps, load_delta: vbtDelta, rpe: plannedRpe, vl: plannedVl, is_primary: true, note: `${vbtCutoff} | SBD腰带护膝` });
        items.push({ ex_id: "db_bstance_rdl", order: 30, sets: Math.max(2, Math.round(scaleSets(p.hypertrophy >= 7 ? 3 : 2, 2, 4) * auxScale)), reps: "8-10次/侧", rpe: 8, note: "单边后侧链保底与骨盆纠偏" });
        if (p.hypertrophy >= 6 && !isDeload && lowerOcc === 0) items.push({ ex_id: "mc_lying_leg_curl", order: 35, sets: scaleSets(3, 2, 3), reps: "10-12次", rpe: 8.5, note: "顶峰收缩2秒 · 挂脚防抽筋" });
        if (!isDeload && p.vbt >= 7 && p.climbing <= 7 && lowerOcc === 0) items.push({ ex_id: "db_farmers_walk", order: 60, sets: 3, reps: "35秒", rpe: 8, note: "核心抗侧屈收尾" });
      } else {
        items.push({ ex_id: "bb_conv_deadlift", order: 20, sets: mainLowerSets, reps: vbtReps, load_delta: vbtDelta, rpe: plannedRpe, vl: plannedVl, is_primary: true, note: `强制佩戴助力带！${vbtCutoff}` });
        items.push({ ex_id: "bb_front_squat", order: 30, sets: Math.max(2, Math.round(scaleSets(p.hypertrophy >= 7 ? 3 : 2, 2, 4) * auxScale)), reps: "6-8次", load_delta: isDeload ? -0.06 : intDelta, rpe: 7.5, vl: 15, note: "直立躯干前链保底 · 解放下背" });
      }
      // Micro-dosing upper push ONLY if hypertrophy >= 6 & weekly pushCount === 1 AND neither adjacent day has upper push!
      if (!isDeload && p.hypertrophy >= 6 && pushCount === 1 && lowerOcc === 0 && !adjHasPush) {
        items.push({ ex_id: "bw_dips", order: 55, sets: p.hypertrophy >= 8 ? 3 : 2, reps: "RPE 8.5 (微量给药)", rpe: 8.5, note: "补齐胸肌 2次/周 黄金频率，零CNS消耗" });
        items.push({ ex_id: "db_lateral_raise", order: 56, sets: 3, reps: "15次 (微量给药)", rpe: 8.5, note: "补齐肩部 2次/周 频率" });
      }
    } else if (modKey === "upper_ab") {
      const effAb = upperCombCount >= 2 ? ((ab === "A" ? upperCombOcc : upperCombOcc + 1) % 2 === 0 ? "A" : "B") : ab;
      items.push({ ex_id: effAb === "A" ? "bw_scapular_pullup" : "sp_band_ytwl", order: 5, sets: 2, reps: "激活热身", rpe: 6, note: "激活肩胛稳定" });

      if (effAb === "A") {
        const mainBenchSets = (!isDeload && pushCount === 1) ? Math.max(3, vbtSets) : vbtSets;
        const remChest = Math.max(0, perPushSessionChest - mainBenchSets);
        items.push({ ex_id: "bb_pause_bench", order: 20, sets: mainBenchSets, reps: p.vbt >= 7 ? "4-5次 (停1s)" : "5-6次 (停1s)", load_delta: vbtDelta, rpe: plannedRpe, vl: plannedVl, is_primary: true, note: vbtCutoff });
        if (remChest >= 1) items.push({ ex_id: "db_incline_press", order: 30, sets: Math.min(4, Math.max(2, Math.ceil(remChest * 0.55))), reps: "8-10次", rpe: 8.5, note: "30°斜凳 · 3秒离心 (稳守胸肌MV底线)" });
        if (remChest >= 4) items.push({ ex_id: "cb_low_high_fly", order: 35, sets: Math.min(4, Math.floor(remChest * 0.45)), reps: "12-15次", rpe: 9, note: "上胸持续张力充血" });
        items.push({ ex_id: p.hypertrophy >= 6 ? "db_single_arm_press" : "bb_ohp", order: 32, sets: p.vbt >= 7 || p.hypertrophy >= 6 ? scaleSets(3, 2, 3) : 2, reps: p.hypertrophy >= 6 ? "8-10次/侧" : "5次@72% 极速记忆", rpe: 7.5, note: "垂直推平衡" });
      } else {
        items.push({ ex_id: "bb_ohp", order: 20, sets: vbtSets, reps: p.vbt >= 7 ? "4-6次" : "6-8次", load_delta: vbtDelta, rpe: plannedRpe, vl: plannedVl, is_primary: true, note: vbtCutoff });
        if (!isDeload && p.vbt >= 8) items.push({ ex_id: "bb_push_press", order: 22, sets: 2, reps: "3次", rpe: 8, vl: 12, note: "借力推举强化全身 RFD" });
        const bPressSets = Math.min(4, Math.max(perPushSessionChest < 6 ? 4 : 3, Math.ceil(perPushSessionChest * 0.55)));
        items.push({ ex_id: p.hypertrophy >= 5 ? "db_flat_press" : "bb_pause_bench", order: 30, sets: bPressSets, reps: p.hypertrophy >= 5 ? "8-10次" : "5次@75% 极速记忆", rpe: 8, note: "水平推肥大/MV保底" });
        if (perPushSessionChest >= 6) items.push({ ex_id: "cb_high_low_fly", order: 35, sets: Math.min(4, Math.max(2, perPushSessionChest - bPressSets)), reps: "12-15次", rpe: 9, note: "胸肌彻底充血" });
      }
      if (!isDeload && (p.vbt >= 7 || p.climbing >= 7) && upperCombOcc === 0) items.push({ ex_id: "bw_explosive_pullup", order: 24, sets: 2, reps: "3-4次", rpe: 8, vl: 12, is_primary: true, note: "RFD 神经激活 · PV > 1.0 m/s" });
      const pullupSets = Math.min(4, Math.max(2, Math.ceil(perPullSessionBack * 0.5)));
      const rowSets = Math.min(4, Math.max(2, perPullSessionBack - pullupSets));
      items.push({ ex_id: "bw_weighted_pullup", order: 26, sets: pullupSets, reps: "4-6次", load_delta: isDeload ? -0.08 : intDelta, rpe: plannedRpe, vl: plannedVl, is_primary: true, note: effAb === "B" ? "对握护肩 · VBT监控" : "攀岩垂直拉力底线" });
      items.push({ ex_id: effAb === "A" ? "bb_landmine_row" : "db_one_arm_row", order: 36, sets: rowSets, reps: "8-10次/侧", rpe: 8, note: "单臂弧形轨迹 · 护腰抗旋" });
      if (p.hypertrophy >= 5) items.push({ ex_id: "db_lateral_raise", order: 42, sets: scaleSets(p.hypertrophy >= 8 ? 4 : 3, 2, 4), reps: "12-15次", rpe: 8.5, note: "三角肌中束宽度" });
      items.push({ ex_id: effAb === "A" ? "cb_face_pull" : "db_trap3_raise", order: 46, sets: p.tendon >= 6 || p.atg >= 6 ? 3 : 2, reps: effAb === "A" ? "15-20次" : "10-12次/侧", rpe: 7.5, note: "肩袖保护" });
    } else if (modKey === "upper_push") {
      items.push({ ex_id: "sp_band_ytwl", order: 5, sets: 2, reps: "肩袖热身", rpe: 6, note: "润滑肩峰下间隙" });
      const bSets = Math.min(4, Math.max(3, vbtSets));
      const remC = Math.max(2, perPushSessionChest - bSets);
      items.push({ ex_id: "bb_pause_bench", order: 20, sets: bSets, reps: "4-6次 (停1s)", load_delta: vbtDelta, rpe: plannedRpe, vl: plannedVl, is_primary: true, note: vbtCutoff });
      items.push({ ex_id: "bb_ohp", order: 25, sets: scaleSets(3, 2, 4), reps: "6-8次", load_delta: isDeload ? -0.06 : intDelta, rpe: 8, vl: plannedVl, is_primary: true, note: "过头垂直推力" });
      items.push({ ex_id: "db_incline_press", order: 32, sets: Math.min(4, Math.ceil(remC * 0.55)), reps: "8-10次", rpe: 8.5, note: "上胸深度拉伸" });
      items.push({ ex_id: "cb_low_high_fly", order: 38, sets: Math.min(4, Math.max(2, remC - Math.ceil(remC * 0.55))), reps: "12-15次", rpe: 9, note: "胸大肌泵感" });
      items.push({ ex_id: "db_lateral_raise", order: 42, sets: scaleSets(3, 2, 4), reps: "12-15次", rpe: 8.5, note: "中束立体感" });
      items.push({ ex_id: "cb_overhead_triceps", order: 45, sets: scaleSets(3, 2, 3), reps: "10-12次", rpe: 8.5, note: "三头长头拉伸肥大" });
    } else if (modKey === "upper_pull") {
      items.push({ ex_id: "bw_scapular_pullup", order: 5, sets: 2, reps: "10次激活", rpe: 6, note: "唤醒下斜方" });
      if (!isDeload && (p.vbt >= 7 || p.climbing >= 7)) items.push({ ex_id: "bw_explosive_pullup", order: 20, sets: 2, reps: "3-4次", rpe: 8, vl: 12, is_primary: true, note: "RFD 神经激活 · PV > 1.0 m/s" });
      items.push({ ex_id: "bw_weighted_pullup", order: 24, sets: Math.min(4, Math.max(2, Math.ceil(perPullSessionBack * 0.4))), reps: "4-6次", load_delta: vbtDelta, rpe: plannedRpe, vl: plannedVl, is_primary: true, note: "垂直拉力核心" });
      items.push({ ex_id: ab === "A" ? "bb_landmine_row" : "db_one_arm_row", order: 32, sets: Math.min(4, Math.max(2, Math.ceil(perPullSessionBack * 0.35))), reps: "8-10次/侧", rpe: 8.5, note: "单臂弧形划船" });
      items.push({ ex_id: "cb_half_kneel_pulldown", order: 36, sets: Math.min(3, Math.max(2, Math.floor(perPullSessionBack * 0.3))), reps: "10-12次/侧", rpe: 8.5, note: "背阔肌全行程拉伸" });
      items.push({ ex_id: "cb_face_pull", order: 42, sets: 3, reps: "15-20次", rpe: 7.5, note: "肩袖外旋" });
      items.push({ ex_id: "db_hammer_curl", order: 45, sets: 3, reps: "10-12次", rpe: 8.5, note: "肱桡肌锁臂厚度" });
    } else if (modKey === "full_body") {
      const effAb = ((ab === "A" ? fullBodyOcc : fullBodyOcc + 1) % 2 === 0) ? "A" : "B";
      const fbSets = Math.min(3, Math.max(2, vbtSets));
      items.push({ ex_id: effAb === "A" ? "bb_back_squat" : "bb_conv_deadlift", order: 20, sets: fbSets, reps: vbtReps, load_delta: vbtDelta, rpe: plannedRpe, vl: plannedVl, is_primary: true, note: effAb === "B" ? `强制助力带！${vbtCutoff}` : vbtCutoff });
      items.push({ ex_id: effAb === "A" ? "bb_pause_bench" : "bb_ohp", order: 24, sets: effAb === "A" ? Math.max(3, fbSets) : fbSets, reps: "4-6次", load_delta: vbtDelta, rpe: plannedRpe, vl: plannedVl, is_primary: true, note: vbtCutoff });
      if (effAb === "B") items.push({ ex_id: "db_flat_press", order: 32, sets: Math.max(2, Math.min(3, perPushSessionChest - 1)), reps: "8-10次", rpe: 8, note: "补充胸部 MV 有效组数" });
      items.push({ ex_id: "bw_weighted_pullup", order: 28, sets: 2, reps: "4-6次", load_delta: isDeload ? -0.06 : intDelta, rpe: 8, vl: plannedVl, is_primary: true, note: "垂直拉力底线 (高效控CNS)" });
      items.push({ ex_id: effAb === "A" ? "db_bstance_rdl" : "bb_front_squat", order: 36, sets: 2, reps: effAb === "A" ? "8-10次/侧" : "6-8次", rpe: 7.8, note: "下肢前后链平衡" });
      items.push({ ex_id: "cb_face_pull", order: 46, sets: 2, reps: "15次", rpe: 7, note: "肩袖平衡" });
    } else if (modKey === "climb_tech") {
      const cg = ClimbGradeEngine.get();
      const dur = isDeload ? 45 : (p.climbing >= 7 ? 75 : 60);
      const volRange = `${cg.flash.font}–${cg.volHigh.font}`;
      items.push({
        ex_id: (!isDeload && p.climbing >= 9 && ab === "B") ? "sp_boulder_4x4" : "sp_boulder_tech",
        order: 30, sets: 1,
        reps: t(`${dur}分钟技术容量局 (${volRange})`, `${dur}m Tech Volume (${volRange})`),
        rpe: p.climbing >= 8 ? 7.5 : 6.5, terrain: "vertical",
        note: t(`高质量容量与静音脚法 · 严禁死磕超纲线路`, `Quiet feet & high-quality volume (${volRange})`)
      });
    } else if (modKey === "climb_peak") {
      const cg = ClimbGradeEngine.get();
      const isProj = !isDeload && p.climbing >= 5;
      items.push({
        ex_id: isProj ? "sp_boulder_project" : "sp_boulder_tech",
        order: 28, sets: 1,
        reps: isProj
          ? t(`${cg.cur.projMin}分钟 ${cg.project.font}(${cg.project.v}) Projecting`, `${cg.cur.projMin}m ${cg.project.font}(${cg.project.v}) Limit Projecting`)
          : t(`60分钟技术抱石 (${cg.flash.font}–${cg.cur.font})`, `60m Tech Bouldering (${cg.flash.font}–${cg.cur.font})`),
        rpe: isProj ? 8.5 : 6.5, terrain: isProj ? "overhang" : "vertical",
        note: t(`当前等级 ${cg.cur.font}(${cg.cur.v}) → 攻坚 ${cg.project.font} · 每把强制休 ${cg.cur.projRest}`, `Current ${cg.cur.font}(${cg.cur.v}) → Target ${cg.project.font} · Rest ${cg.cur.projRest}/burn`)
      });
    } else if (modKey === "hang_max") {
      const cg = ClimbGradeEngine.get();
      if (!isDeload && climbPeakOcc <= 1) {
        if (!cg.cur.allowMaxHang) {
          items.push({
            ex_id: "sp_density_hang_40", order: 18, sets: 1,
            reps: t(`8轮 × (10s拉/50s休) @ ${Math.round(cg.cur.hangPctMvc*100)}%`, `8×(10s/50s) @ ${Math.round(cg.cur.hangPctMvc*100)}%`),
            rpe: 5.5,
            note: t(`🛡️ 等级 ${cg.cur.font} 自动护指降阶：用低载密度悬垂替代90%极限挂板`, `🛡️ Grade ${cg.cur.font} Pulley Guard: Density hang replaces 90% max hang`)
          });
        } else {
          items.push({
            ex_id: "sp_max_hang_20mm", order: 18,
            sets: p.climbing >= 9 ? Math.min(5, cg.cur.hangSets + 1) : cg.cur.hangSets,
            reps: t(`7秒 @ ${Math.round(cg.cur.hangPctMvc * 100)}% MVC (${cg.cur.hangEdgeMm}mm)`, `7s @ ${Math.round(cg.cur.hangPctMvc * 100)}% MVC (${cg.cur.hangEdgeMm}mm)`),
            rpe: 9, is_primary: true,
            note: t(`按 ${cg.cur.font} 匹配 ${cg.cur.hangEdgeMm}mm 边条 · 神经100%新鲜先挂板再上墙`, `${cg.cur.hangEdgeMm}mm edge matched for ${cg.cur.font} · Hang fresh before wall`)
          });
        }
      }
    } else if (modKey === "hang_40") {
      items.push({ ex_id: "sp_density_hang_40", order: 52, sets: 1, reps: p.tendon >= 4 || p.climbing >= 4 ? "10轮 × (10s拉/50s休)" : "6轮 × (10s拉/50s休)", rpe: 4, note: "严格双脚踩地 40% 拉力 · 滑轮营养泵" });
    } else if (modKey === "cardio_z2_bike") {
      items.push({ ex_id: "sp_zone2_bike", order: 70, sets: 1, reps: `${z2Min}分钟 Zone 2`, rpe: 4.5, note: "65–72% HRmax 鼻呼吸 · 错开 Z4/Z5 日" });
    } else if (modKey === "cardio_z2_run") {
      items.push({ ex_id: "sp_zone2_run", order: 70, sets: 1, reps: `${z2Min}分钟轻松跑`, rpe: 4.5, note: "178 高步频鼻呼吸 · 错开 Z4/Z5 日" });
    } else if (modKey === "cardio_z4") {
      if (!isDeload) items.push({ ex_id: "sp_c2_z4", order: 75, sets: 1, reps: "8分做/4分休 ×3", rpe: 8.5, note: "轻勾手柄防炸前臂 · 错开 Z2 日" });
      else items.push({ ex_id: "sp_c2_light_recovery", order: 75, sets: 1, reps: "20分钟轻松排酸", rpe: 4, note: "减载周降为轻松划船" });
    } else if (modKey === "cardio_z5") {
      if (!isDeload) items.push({ ex_id: p.cardio >= 8 ? "sp_c2_z5_4x4" : "sp_c2_z5_sprint", order: 75, sets: 1, reps: p.cardio >= 8 ? "4分做/3分休 ×4" : "90s/60s ×6", rpe: 9.0, note: "轻勾手柄防炸前臂 · 错开 Z2 日" });
      else items.push({ ex_id: "sp_c2_light_recovery", order: 75, sets: 1, reps: "20分钟轻松排酸", rpe: 4, note: "减载周降为轻松划船" });
    } else if (modKey === "cardio_hiit_ab") {
      if (!isDeload && p.cardio >= 4) {
        items.push({ ex_id: ab === "A" ? "sp_c2_z4" : (p.cardio >= 8 ? "sp_c2_z5_4x4" : "sp_c2_z5_sprint"), order: 75, sets: 1, reps: ab === "A" ? "8分做/4分休 ×3 (PM)" : "4分做/3分休 ×4 (PM)", rpe: 8.5, note: "与 Z2 日严格错开 · 轻勾手柄" });
      }
    } else if (modKey === "atg_lower") {
      items.push({ ex_id: "sp_atg_sled_reverse", order: 4, sets: 1, reps: p.atg >= 7 ? "8分钟倒走" : "5分钟热身", rpe: 6, note: "无离心膝周滑液灌注" });
      if (p.atg >= 4) items.push({ ex_id: ab === "A" ? "db_atg_split_squat" : "sp_atg_poliquin_stepup", order: 40, sets: Math.max(2, Math.round(scaleSets(p.atg >= 8 ? 3 : 2, 2, 3) * auxScale)), reps: ab === "A" ? "6-8次/侧" : "15次/侧", rpe: 7.5, note: "ATG 全屈膝韧性" });
      if (p.atg >= 6) items.push({ ex_id: "bw_tibialis_raise", order: 48, sets: 2, reps: "20次", rpe: 7, note: "膝前减震防线" });
    } else if (modKey === "patellar_iso") {
      items.push({ ex_id: "mc_patellar_iso", order: 50, sets: p.tendon >= 5 ? 3 : 2, reps: "45秒 @ 60°-70°", rpe: 8, note: "髌腱重载等长胶原重塑" });
    } else if (modKey === "tendon_ecc") {
      items.push({ ex_id: "bw_eccentric_calf", order: 54, sets: p.tendon >= 7 ? 3 : 2, reps: "10-12次/侧", rpe: 7.5, note: "4.5s极慢离心护跟腱" });
      items.push({ ex_id: "db_wrist_eccentric_flex", order: 56, sets: p.tendon >= 7 ? 3 : 2, reps: "10-12次/侧", rpe: 7.5, note: "4秒慢离心防高尔夫球肘" });
      items.push({ ex_id: "db_wrist_eccentric_ext", order: 57, sets: p.tendon >= 7 ? 3 : 2, reps: "12-15次/侧", rpe: 7.5, note: "拮抗腕背伸" });
    } else if (modKey === "bone_plyo") {
      if (!isDeload && p.bone >= 4) {
        items.push({ ex_id: ab === "A" ? "bw_drop_jump" : "bw_multi_hops", order: 12, sets: p.bone >= 8 ? 4 : 3, reps: ab === "A" ? "4次 @ 25-30cm" : "8跳/侧", rpe: 7.5, vl: 10, is_bone: true, note: "自动排在下肢主项前：股骨颈/胫骨成骨冲击 + PAP" });
      } else if (!isDeload) {
        items.push({ ex_id: "sp_box_jump", order: 12, sets: 3, reps: "4次", rpe: 7, vl: 10, is_bone: true, note: "低冲击 PAP 激活，走下跳箱" });
      }
    } else if (modKey === "bone_upper") {
      if (!isDeload && p.bone >= 4) {
        items.push({
          ex_id: ab === "A" ? "sp_medball_chest_pass" : (p.bone >= 7 ? "bw_incline_plyo_pushup" : "sp_medball_slam"),
          order: 12,
          sets: p.bone >= 8 ? 4 : 3,
          reps: ab === "A" ? "5次 @ 3-5kg药球" : (p.bone >= 7 ? "5次 @ 50cm高箱" : "5-6次 @ 4-8kg砸球"),
          rpe: 7.0, vl: 10, is_bone: true,
          note: "自动排在上肢主项前：桡骨远端/肱骨高应变率成骨 + PAP 激活 (护腕)"
        });
      } else if (!isDeload) {
        items.push({ ex_id: "sp_medball_slam", order: 12, sets: 2, reps: "5次 @ 4-6kg", rpe: 6.0, vl: 10, is_bone: true, note: "零腕冲击上肢成骨/RFD维持" });
      }
    } else if (modKey === "pogo_hops") {
      if (!isDeload) items.push({ ex_id: "bw_pogo_hops", order: 15, sets: p.bone >= 6 ? 3 : 2, reps: "25-30秒", rpe: 6, is_bone: true, note: "跟腱弹簧刚性 + 成骨微刺激" });
    } else if (modKey === "mobility_flow") {
      items.push({ ex_id: "sp_band_ytwl", order: 6, sets: 2, reps: "肩袖激活", rpe: 5.5, note: "润滑肩关节" });
      items.push({ ex_id: "bw_lizard_rotation", order: 7, sets: 2, reps: "6次/侧", rpe: 5, note: "打开髋屈肌与胸椎" });
      items.push({ ex_id: "bw_ankle_dorsiflexion", order: 8, sets: 2, reps: "15次/侧", rpe: 5, note: "高踩脚踝背屈" });
    } else if (modKey === "pilates_core") {
      items.push({ ex_id: "sp_pilates_reformer", order: 20, sets: 1, reps: "50分钟 (AM)", rpe: 5, note: "骨盆中立与核心分节控制" });
      items.push({ ex_id: "bw_single_leg_balance", order: 30, sets: 3, reps: "45秒/侧", rpe: 5, note: "赤脚闭眼本体感觉" });
      if (p.atg >= 4) items.push({ ex_id: "bw_tibialis_raise", order: 35, sets: p.atg >= 7 ? 3 : 2, reps: "20次", rpe: 7, note: "膝前减震防线" });
      if (p.atg >= 6) items.push({ ex_id: ab === "A" ? "bw_couch_stretch" : "sp_atg_pancake", order: 40, sets: 2, reps: "60秒/侧", rpe: 5, note: "ATG 深度开髋" });
      if (p.tendon >= 5 || p.atg >= 5) items.push({ ex_id: "db_ext_rotation", order: 44, sets: 2, reps: "10-12次/侧", rpe: 7, note: "4秒离心肩袖外旋" });
    } else if (modKey === "nsdr_rest") {
      items.push({ ex_id: "sp_nsdr", order: 90, sets: 1, reps: "15-20分钟", rpe: 2, note: "副交感神经重启 · 拉高次日 HRV" });
      if (p.atg >= 6) items.push({ ex_id: "bw_90_90_hip", order: 92, sets: 2, reps: "10次", rpe: 3, note: "温和保持髋关节活动度" });
    }
    return items;
  },

  // Compose & deduplicate multiple atomic modules on one day in biomechanically optimal order!
  buildDayItems(modList, ctx, freqMeta) {
    const mods = (modList && modList.length) ? modList : ["nsdr_rest"];
    const merged = [];
    const seen = new Set();
    mods.forEach(mk => {
      this.buildModuleItems(mk, ctx, freqMeta).forEach(it => {
        if (!seen.has(it.ex_id)) { seen.add(it.ex_id); merged.push(it); }
      });
    });
    merged.sort((a, b) => (a.order || 50) - (b.order || 50));
    return merged.map(({ order, ...clean }) => clean);
  },

  synthesize(cfg) {
    const p = cfg.priorities;
    const blueprint = normalizeBlueprint(cfg.blueprint);
    const applyDis = cfg._skipDisruptions ? [] : (cfg.disruptions || []);
    const disOverlay = DisruptionEngine.buildDateMap(applyDis);

    // Base weeks + dynamic extension if shift_extend strategy is active!
    const baseWeeks = this.computeWeeksCount(cfg.start_date, cfg.end_date);
    const totalW = Math.min(12, baseWeeks + disOverlay.totalExtendWeeks);
    const effEndDate = disOverlay.totalExtendWeeks > 0
      ? addDays(cfg.start_date, totalW * 7 - 1)
      : cfg.end_date;

    const hasDeload = cfg.include_deload && totalW >= 4;
    const loadWeeks = hasDeload ? totalW - 1 : totalW;

    // Pre-scan weekly frequencies across stacked modules
    const hasMod = (s, list) => getSlotModules(s).some(m => list.includes(m));
    const lowerCount = blueprint.filter(s => hasMod(s, ["lower_ab", "lower_squat", "lower_hinge"])).length;
    const upperCombCount = blueprint.filter(s => hasMod(s, ["upper_ab"])).length;
    const pushCount = blueprint.filter(s => hasMod(s, ["upper_ab", "upper_push", "full_body"])).length;
    const pullCount = blueprint.filter(s => hasMod(s, ["upper_ab", "upper_pull", "full_body"])).length;
    const climbDays = blueprint.filter(s => hasMod(s, ["climb_tech", "climb_peak", "hang_max"])).length;

    // Track effective training progression index (pauses progression during travel/illness weeks so post-disruption picks up smoothly!)
    let activeTrainWeekCursor = 0;
    const weeks = [];

    for (let wi = 0; wi < totalW; wi++) {
      const wStart = addDays(cfg.start_date, wi * 7);
      const wEnd = addDays(wStart, 6);

      // Inspect how many days in this week are travel/illness/ramp
      let travelDays = 0, illDays = 0, rampDays = 0;
      for (let di = 0; di < 7; di++) {
        const hit = disOverlay.map[addDays(wStart, di)];
        if (hit?.kind === "disruption") {
          if (hit.dis.type === "travel") travelDays++; else illDays++;
        } else if (hit?.kind === "ramp") {
          rampDays++;
        }
      }
      const isMostlyDisrupted = (travelDays + illDays) >= 4;
      // Smart Deload Protection: don't schedule Deload right on top of a disruption or immediately after a long stop!
      const prevWeekDisrupted = wi > 0 && (weeks[wi - 1].dis_summary?.disruptedDays || 0) >= 4;
      const isDeload = hasDeload && wi === totalW - 1 && !isMostlyDisrupted && !prevWeekDisrupted;
      const ab = wi % 2 === 0 ? "A" : "B";

      let phaseName, volMult, intDelta, plannedRpe, plannedVl, vbtCutoff;
      if (isDeload) {
        phaseName = "减载超量恢复 (Deload)";
        volMult = 0.52; intDelta = -0.075; plannedRpe = 6.5; plannedVl = 8;
        vbtCutoff = "MV > 0.65 m/s | 极速轻载不力竭";
      } else {
        const effLoadDenom = Math.max(1, loadWeeks - 1);
        const prog = Math.min(1, activeTrainWeekCursor / effLoadDenom);
        if (prog < 0.25) { phaseName = "适应积累 (Intro)"; volMult = 0.88; intDelta = -0.025; plannedRpe = 7.5; }
        else if (prog < 0.65) { phaseName = "容量爬坡 (Accumulation)"; volMult = 1.00; intDelta = 0.0; plannedRpe = 8.0; }
        else if (prog < 0.90) { phaseName = "强度强化 (Intensification)"; volMult = 1.08; intDelta = 0.025; plannedRpe = 8.5; }
        else { phaseName = "峰值过载 (Peak Overreach)"; volMult = 1.12; intDelta = 0.04; plannedRpe = 9.0; }
        plannedVl = p.vbt >= 7 ? 13 : 19;
        vbtCutoff = p.vbt >= 7 ? "MV 0.30-0.48 m/s | 严格 10-15% 掉速停" : "MV 0.30-0.50 m/s | 掉速 > 20% 停";
        if (!isMostlyDisrupted && rampDays < 5) activeTrainWeekCursor++;
      }

      if (illDays >= 3) phaseName = `🤒 病休调整周 (${illDays}天)`;
      else if (travelDays >= 3) phaseName = `✈️ 旅游调整周 (${travelDays}天)`;
      else if (rampDays >= 3) phaseName = `🔄 归来重启过渡周 (${rampDays}天阶梯)`;

      const scaleSets = (base, minS = 1, maxS = 6) => isDeload ? Math.max(minS, Math.round(base * 0.55)) : Math.max(minS, Math.min(maxS, Math.round(base * volMult)));
      const vbtSets = isDeload ? 2 : (p.vbt >= 8 ? scaleSets(4, 3, 5) : (p.vbt >= 5 ? scaleSets(3, 2, 4) : 2));
      const vbtReps = p.vbt >= 8 ? "2-4次" : (p.vbt >= 5 ? "3-5次" : "3-4次 (维持)");
      const vbtDelta = isDeload ? -0.08 : (intDelta + (p.vbt >= 8 ? 0.025 : (p.vbt <= 2 ? -0.04 : 0)));

      const ctx = { p, ab, isDeload, volMult, intDelta, vbtCutoff, vbtSets, vbtReps, vbtDelta, plannedVl, plannedRpe, scaleSets };
      let lowerOcc = 0, upperCombOcc = 0, fullBodyOcc = 0, climbPeakOcc = 0;

      const days = blueprint.map((slot, dIdx) => {
        const dayDate = addDays(wStart, dIdx);
        const mods = getSlotModules(slot);
        const sum = summarizeDayModules(mods);
        const prevSlot = blueprint[(dIdx + 6) % 7], nextSlot = blueprint[(dIdx + 1) % 7];
        const adjHasPush = hasMod(prevSlot, ["upper_ab", "upper_push", "full_body"]) || hasMod(nextSlot, ["upper_ab", "upper_push", "full_body"]);
        const freqMeta = { lowerCount, lowerOcc, pushCount, pullCount, upperCombCount, upperCombOcc, fullBodyOcc, climbPeakOcc, adjHasPush, climbDays };
        const items = this.buildDayItems(mods, ctx, freqMeta);
        if (hasMod(slot, ["lower_ab", "lower_squat", "lower_hinge"])) lowerOcc++;
        if (hasMod(slot, ["upper_ab"])) upperCombOcc++;
        if (hasMod(slot, ["full_body"])) fullBodyOcc++;
        if (hasMod(slot, ["climb_peak", "hang_max"])) climbPeakOcc++;

        let dayObj = {
          day: WEEKDAY_NAMES[dIdx],
          date: dayDate,
          modules: [...mods],
          title: sum.title,
          tag: isDeload && !sum.isRest ? "DELOAD" : sum.tag,
          recovery_ids: [...(slot.recovery || [])],
          recovery: this.formatRecoveryText(slot.recovery),
          est_dur: isDeload ? Math.round(sum.estDur * 0.7) : sum.estDur,
          est_rpe: isDeload ? Math.max(2, sum.estRpe - 1.5) : sum.estRpe,
          items
        };

        // Dynamically apply Travel / Illness / Post-Disruption Re-Ramp override for this exact calendar date!
        const hit = disOverlay.map[dayDate];
        if (hit) {
          if (hit.kind === "disruption") {
            const ov = DisruptionEngine.buildDisruptionDay(hit.dis, hit.dayOffset);
            dayObj = { ...dayObj, ...ov, modules: hit.dis.type === "illness" ? ["nsdr_rest"] : dayObj.modules };
          } else if (hit.kind === "ramp" && !sum.isRest) {
            dayObj = DisruptionEngine.applyRampToDay(dayObj, hit.stage, hit.dayInStage, hit.dis);
          }
        }
        return dayObj;
      });

      weeks.push({
        week_num: wi + 1, ab, is_deload: isDeload, phase_name: phaseName,
        start_date: wStart, end_date: wEnd, vol_mult: volMult, int_delta: intDelta, vbt_cutoff: vbtCutoff,
        dis_summary: { travelDays, illDays, rampDays, disruptedDays: travelDays + illDays },
        days
      });
    }
    return {
      ...cfg,
      blueprint,
      disruptions: disOverlay.list,
      effective_end_date: effEndDate,
      extended_weeks: disOverlay.totalExtendWeeks,
      total_weeks: totalW,
      weeks
    };
  }
};

/* =========================================================
   MULTI-TISSUE PHYSIOLOGICAL RECOVERY CURVE ENGINE (v4.7)
   Banister Impulse-Response + EIMD/DOMS Delayed Trough + Magnusson Biphasic Tendon Collagen Model
   ========================================================= */
const RECOVERY_TISSUES = [
  { key: "cns",    label: "🧠 CNS中枢神经",   short: "CNS",  color: "#38bdf8", wA: 0.80, tauA: 16, wB: 0.20, tauP: 14, wS: 0.11, tauS: 48, capS: 4.5, desc: "中枢运动单位募集与自主神经 HRV，36-48h 回满" },
  { key: "back",   label: "💪 背部/拉力链",   short: "背拉", color: "#10b981", wA: 0.48, tauA: 15, wB: 0.66, tauP: 20, wS: 0.12, tauS: 62, capS: 5.0, desc: "背阔肌/菱形肌/肱桡肌，20-24h DOMS谷，48h修复" },
  { key: "pulley", label: "🤏 手指滑轮/肌腱", short: "滑轮", color: "#a855f7", wA: 0.40, tauA: 18, wB: 0.78, tauP: 24, wS: 0.10, tauS: 78, capS: 4.5, desc: "A2/A4滑轮与指屈肌腱 (Magnusson双相胶原：24h降解谷，48-72h净合成)" },
  { key: "lower",  label: "🦵 下肢与脊柱轴",  short: "下肢", color: "#f59e0b", wA: 0.52, tauA: 16, wB: 0.68, tauP: 22, wS: 0.12, tauS: 68, capS: 5.0, desc: "股四/后侧链/脊柱竖脊肌，深蹲硬拉后需48-60h恢复" },
  { key: "push",   label: "💥 上肢推力链",    short: "上推", color: "#fb7185", wA: 0.48, tauA: 14, wB: 0.58, tauP: 18, wS: 0.12, tauS: 60, capS: 5.0, desc: "胸大肌/三角肌/肱三头，48h回满" },
  { key: "glyco",  label: "⚡ 肌糖原/代谢",   short: "糖原", color: "#22d3ee", wA: 0.86, tauA: 14, wB: 0.10, tauP: 10, wS: 0.08, tauS: 40, capS: 3.5, desc: "肌糖原储备与 AMPK/mTOR 代谢平衡，24-36h 补满" }
];

const MODALITY_RECOVERY_BOOST = {
  sauna:           { lower: 0.14, push: 0.12, back: 0.12, cns: 0.08, pulley: 0.06, glyco: 0.04 },
  bemer:           { lower: 0.12, push: 0.10, back: 0.10, pulley: 0.14, cns: 0.05, glyco: 0.05 },
  air_relax:       { lower: 0.18, glyco: 0.08, cns: 0.04 },
  cryo:            { cns: 0.18, lower: 0.12, back: 0.10, pulley: 0.08 },
  float:           { cns: 0.24, back: 0.08, lower: 0.08, glyco: 0.06 },
  ice_bath:        { cns: 0.12, lower: 0.14, back: 0.08 },
  compex:          { lower: 0.14, back: 0.14, push: 0.10, pulley: 0.12, glyco: 0.06 },
  nsdr:            { cns: 0.20, glyco: 0.06 },
  compression_2xu: { lower: 0.10, back: 0.05, glyco: 0.04 },
  foam_roll:       { lower: 0.06, back: 0.06, push: 0.05 }
};

const RecoveryEngine = {
  // Translate an audited synthesized day + its blueprint slot into acute tissue impulses (0..55)
  computeDayImpulse(dayObj, dayAudit, slot) {
    const mods = getSlotModules(slot || dayObj);
    const recs = (slot && slot.recovery) || dayObj.recovery_ids || [];
    const sum = summarizeDayModules(mods);
    const m = dayAudit.muscles;

    // 1. CNS impulse from RTS Central Stress (+ immune tax on illness days)
    let cns = Math.min(54, dayAudit.rtsCentral * 6.8 + (dayAudit.hiMin > 0 ? 5 : 0));
    if (dayObj.dis_kind === "illness") cns = Math.max(cns, dayObj.tag === "SICK REST" ? 20 : 12);

    // 2. Back / Pulling chain impulse (barbell/pullups + bouldering back demand!)
    let back = Math.min(54, m.back * 5.2 + (mods.includes("climb_peak") ? 14 : 0) + (mods.includes("climb_tech") ? 11 : 0));
    if (mods.includes("upper_pull") || mods.includes("upper_ab")) back = Math.max(back, 36);
    if (mods.includes("full_body")) back = Math.max(back, 28);

    // 3. Finger Pulleys & FDP/FDS Tendon impulse (40% density hang is restorative, NOT fatiguing!)
    let pulley = 0;
    const onlyDensityHang = mods.includes("hang_40") && !sum.hasClimb && !mods.includes("hang_max") && !mods.includes("upper_pull") && !mods.includes("upper_ab");
    if (onlyDensityHang) {
      pulley = -5.5; // Restorative collagen remodeling wave!
    } else {
      const cgP = ClimbGradeEngine.get().cur;
      pulley = Math.min(58,
        (mods.includes("climb_peak") ? Math.round(36 * cgP.pulleyMult) : 0) +
        (mods.includes("hang_max") ? Math.round((cgP.allowMaxHang ? 30 : 12) * cgP.pulleyMult) : 0) +
        (mods.includes("climb_tech") ? Math.round(22 * (0.5 + 0.5 * cgP.pulleyMult)) : 0) +
        (mods.includes("upper_pull") ? 18 : 0) +
        (mods.includes("upper_ab") ? 14 : 0) +
        (mods.includes("full_body") ? 10 : 0) +
        (mods.includes("tendon_ecc") ? 6 : 0) +
        (dayAudit.gripStress * 0.35)
      );
      if (mods.includes("hang_40")) pulley = Math.max(0, pulley - 4);
    }

    // 4. Lower-Body + Axial Spine impulse
    const lowerSets = m.quads + m.post;
    const lower = Math.min(56,
      lowerSets * 3.8 + dayAudit.axial * 0.72 +
      (mods.includes("bone_plyo") ? 8 : 0) +
      (mods.includes("cardio_z4") || mods.includes("cardio_z5") || mods.includes("cardio_hiit_ab") ? 7 : 0)
    );

    // 5. Upper Push impulse
    const push = Math.min(54, m.chest * 4.4 + m.shoulder * 2.2);

    // 6. Glycogen & Metabolic impulse
    const glyco = Math.min(54,
      dayAudit.hiMin * 1.15 + dayAudit.z2Min * 0.34 +
      (dayAudit.rtsCentral + dayAudit.rtsPeripheral) * 1.45
    );

    // Cold blunting check (Cryo / Ice Bath on strength or tendon day blunts mTOR/collagen supercompensation)
    const coldBlunt = (sum.hasStrength || sum.hasTendon) && (recs.includes("cryo") || recs.includes("ice_bath"));

    // Compute tissue recovery acceleration boosts from day's modalities
    const boosts = { cns: 0, back: 0, pulley: 0, lower: 0, push: 0, glyco: 0 };
    recs.forEach(rid => {
      const bm = MODALITY_RECOVERY_BOOST[rid];
      if (!bm) return;
      Object.entries(bm).forEach(([tk, val]) => {
        // Cold on strength day doesn't boost adaptation for muscle/tendon
        if (coldBlunt && (rid === "cryo" || rid === "ice_bath") && tk !== "cns") return;
        boosts[tk] = Math.min(0.42, (boosts[tk] || 0) + val);
      });
    });
    if (mods.includes("hang_40")) boosts.pulley = Math.min(0.42, boosts.pulley + 0.16);

    // Primary tissues heavily demanded by this day's planned workout (for collision checking)
    const demanded = [];
    if (cns >= 22) demanded.push("cns");
    if (back >= 20 || sum.hasClimb) demanded.push("back");
    if (pulley >= 18 || sum.hasClimb || mods.includes("hang_max")) demanded.push("pulley");
    if (lower >= 22 || mods.some(mk => TRAINING_MODULES[mk]?.lower)) demanded.push("lower");
    if (push >= 20 || mods.some(mk => TRAINING_MODULES[mk]?.push)) demanded.push("push");
    if (glyco >= 28 || sum.hasHiit) demanded.push("glyco");

    // Schema v2 Recovery Interval Scaling: stretches/shortens tissue time constant based on actual exercise recovery_interval_hours!
    const rh = dayAudit.maxRecHrs || { cns: 36, muscle: 42, tendon: 48 };
    const tauScale = {
      cns:    Math.max(0.72, Math.min(1.38, (rh.cns || 36) / 42)),
      back:   Math.max(0.75, Math.min(1.35, (rh.muscle || 42) / 46)),
      lower:  Math.max(0.75, Math.min(1.40, (rh.muscle || 42) / 48)),
      push:   Math.max(0.75, Math.min(1.30, (rh.muscle || 42) / 46)),
      pulley: Math.max(0.72, Math.min(1.55, ((rh.tendon || 48) / 54) * ClimbGradeEngine.get().cur.pulleyTauMult)),
      glyco:  1.0
    };
    return { loads: { cns, back, pulley, lower, push, glyco }, boosts, tauScale, maxRecHrs: rh, coldBlunt, demanded, mods, recs, sum };
  },

  evalImpulse(tissue, D, dtHours, boost, coldBlunt, tauScale = 1.0) {
    if (dtHours < 0) return { fat: 0, sup: 0 };
    if (D < 0) {
      // Restorative stimulus (40% density hang): gentle positive collagen boost
      return { fat: 0, sup: Math.abs(D) * Math.exp(-dtHours / 28.0) };
    }
    if (D === 0) return { fat: 0, sup: 0 };
    const te = (dtHours / Math.max(0.7, tauScale || 1.0)) * (1.0 + Math.min(0.45, boost || 0));
    const acute = tissue.wA * D * Math.exp(-te / tissue.tauA);
    const delayed = tissue.wB * D * (te / tissue.tauP) * Math.exp(1.0 - te / tissue.tauP);
    const effWs = tissue.wS * (coldBlunt ? 0.35 : 1.0);
    const sup = effWs * D * (te / tissue.tauS) * Math.exp(1.0 - te / tissue.tauS) * (1.0 - Math.exp(-te / tissue.tauA));
    return { fat: acute + delayed, sup };
  },

  // Steady-state 168-hour periodic simulation (2h step = 85 points from 0h..168h)
  simulateWeek(weekObj, blueprint, opts = {}) {
    const bp = normalizeBlueprint(blueprint || weekObj.days);
    const weekAud = auditWeek(weekObj);
    const dayData = weekObj.days.map((d, i) => this.computeDayImpulse(d, weekAud.dayAudits[i], bp[i]));

    // Optional live cockpit baseline offset (WHOOP HRV / VBT / Pulley stiffness / Patellar pain)
    const autoOffsets = { cns: 0, back: 0, pulley: 0, lower: 0, push: 0, glyco: 0 };
    if (opts.applyAuto && APP.auto) {
      if (APP.auto.hrv === "yellow") { autoOffsets.cns -= 10; autoOffsets.glyco -= 6; }
      if (APP.auto.hrv === "red") { autoOffsets.cns -= 22; autoOffsets.glyco -= 12; autoOffsets.back -= 6; autoOffsets.lower -= 6; }
      if (APP.auto.vbt === "mild") autoOffsets.cns -= 7;
      if (APP.auto.vbt === "severe") autoOffsets.cns -= 16;
      if (APP.auto.pulley > 0) autoOffsets.pulley -= APP.auto.pulley * 7.5;
      if (APP.auto.patellar > 0) autoOffsets.lower -= APP.auto.patellar * 5.0;
    }

    const evalAtHour = (absHour, includeSameHour = false) => {
      const state = {};
      RECOVERY_TISSUES.forEach(t => {
        let totalFat = 0, totalSup = 0;
        // Sum impulses from 2 prior cycles + current cycle (steady-state periodic!)
        for (let cyc = 0; cyc < 3; cyc++) {
          for (let pd = 0; pd < 7; pd++) {
            const tSess = cyc * 168 + pd * 24 + 10; // sessions modeled at 10:00 each day
            const dt = absHour - tSess;
            if (includeSameHour ? dt >= 0 : dt > 0) {
              const D = dayData[pd].loads[t.key] || 0;
              if (D !== 0) {
                // Effective recovery boost averages session day + following recovery day
                const b = (dayData[pd].boosts[t.key] || 0) * 0.52 + (dayData[(pd + 1) % 7].boosts[t.key] || 0) * 0.48;
                const r = this.evalImpulse(t, D, dt, b, dayData[pd].coldBlunt, dayData[pd].tauScale?.[t.key] || 1.0);
                totalFat += r.fat;
                totalSup += r.sup;
              }
            }
          }
        }
        const cappedSup = Math.min(t.capS, totalSup);
        const val = 100.0 - totalFat + cappedSup + (autoOffsets[t.key] || 0);
        state[t.key] = Math.round(Math.max(15, Math.min(106, val)) * 10) / 10;
      });
      return state;
    };

    // Sample week 3 (hours 336..504) every 2 hours -> 85 points
    const series = [];
    for (let h = 0; h <= 168; h += 2) {
      series.push({ hour: h, dayIdx: Math.min(6, Math.floor(h / 24)), values: evalAtHour(336 + h, true) });
    }

    // Exact Pre-Session (just before 10:00) and Post-Session (at 10:00 right after load) for each day
    const preSession = [];
    const postSession = [];
    const collisions = []; // { dayIdx, tissueKey, label, preVal, severity, causeDay }

    for (let d = 0; d < 7; d++) {
      const pre = evalAtHour(336 + d * 24 + 10, false);
      const post = evalAtHour(336 + d * 24 + 10, true);
      preSession.push(pre);
      postSession.push(post);

      // Check collisions: if a day demands a tissue while its pre-session readiness is low!
      dayData[d].demanded.forEach(tk => {
        const val = pre[tk];
        const tObj = RECOVERY_TISSUES.find(x => x.key === tk);
        // Trace the TRUE highest-fatigue prior day instead of blindly blaming (d - 1)!
        let causeDay = (d + 6) % 7, maxFat = -1;
        for (let off = 1; off <= 6; off++) {
          const pd = (d - off + 7) % 7;
          const D = dayData[pd].loads[tk] || 0;
          if (D > 0) {
            const b = (dayData[pd].boosts[tk] || 0) * 0.52 + (dayData[(pd + 1) % 7].boosts[tk] || 0) * 0.48;
            const r = this.evalImpulse(tObj, D, off * 24, b, dayData[pd].coldBlunt, dayData[pd].tauScale?.[tk] || 1.0);
            if (r.fat > maxFat) { maxFat = r.fat; causeDay = pd; }
          }
        }
        const isHighDemand = (tk === "pulley" && (dayData[d].mods.includes("climb_peak") || dayData[d].mods.includes("hang_max")))
          || (tk === "back" && (dayData[d].loads.back >= 28))
          || (tk === "lower" && dayData[d].loads.lower >= 30)
          || (tk === "cns" && dayData[d].loads.cns >= 28);
        const errTh = isHighDemand ? 72 : 64;
        const warnTh = isHighDemand ? 80 : 73;
        if (val < errTh) {
          collisions.push({ dayIdx: d, tissueKey: tk, label: tObj.label, preVal: val, severity: 2, causeDay });
        } else if (val < warnTh) {
          collisions.push({ dayIdx: d, tissueKey: tk, label: tObj.label, preVal: val, severity: 1, causeDay });
        }
      });
    }

    // Weekly summary metrics per tissue
    const summary = {};
    RECOVERY_TISSUES.forEach(t => {
      const preVals = preSession.map(p => p[t.key]);
      const allVals = series.map(s => s.values[t.key]);
      summary[t.key] = {
        minPre: Math.min(...preVals),
        avgPre: Math.round((preVals.reduce((a, b) => a + b, 0) / 7) * 10) / 10,
        minAll: Math.min(...allVals),
        maxAll: Math.max(...allVals),
        superHours: series.filter(s => s.values[t.key] > 100.2).length * 2
      };
    });

    // Compute total modality acceleration ROI across the week
    const totalBoostPct = Math.round(
      dayData.reduce((acc, dd) => acc + Object.values(dd.boosts).reduce((a, b) => a + b, 0), 0) / (7 * 6) * 100
    );

    return { series, preSession, postSession, dayData, collisions, summary, totalBoostPct, autoOffsets };
  }
};

/* =========================================================
   6-AXIS LONGITUDINAL BLUEPRINT AUDIT ENGINE (TRUE FOOLPROOF GUARD!)
   Audits the ACTUAL synthesized A/B loading weeks across 6 physiological axes:
     1. 48h Muscle / Spine / Pulley / Consecutive-CNS Recovery Windows
     2. Weekly Muscle Volume Floors (MV) & Ceilings (MRV) + Session Junk-Volume Cap
     3. Upper/Lower Balance & Push/Pull Ratio
     4. Horizontal 1-10 Priorities vs Vertical 7-Day Blueprint Consistency
     5. Systemic RTS Central / sRPE Overload & Rest-Day Minimum
     6. Cold-Exposure / Interference Window Conflicts
   ========================================================= */
function getRtsSafetyCap(budgetCap) {
  const b = Number(budgetCap || 38);
  if (b <= 32) return { err: 21.0, warn: 17.5 };
  if (b >= 44) return { err: 29.0, warn: 25.0 };
  return { err: 25.0, warn: 21.5 };
}

function auditFullBlueprint(draftMeso) {
  const errors = [];   // { msg, detail }
  const warnings = []; // { msg, detail }
  const dayLevel = [0, 0, 0, 0, 0, 0, 0]; // 0=ok, 1=warn, 2=error
  const dayNotes = [[], [], [], [], [], [], []];

  const markDay = (idx, lvl, shortMsg) => {
    if (lvl > dayLevel[idx]) dayLevel[idx] = lvl;
    if (shortMsg && !dayNotes[idx].includes(shortMsg)) dayNotes[idx].push(shortMsg);
  };
  const pushErr = (msg, detail = "") => errors.push({ msg, detail });
  const pushWarn = (msg, detail = "") => warnings.push({ msg, detail });

  const blueprint = normalizeBlueprint(draftMeso.blueprint);
  const sim = MesoEngine.synthesize({ ...draftMeso, blueprint, include_deload: false, _skipDisruptions: true });
  const wA = sim.weeks[0];
  const wB = sim.weeks[1] || sim.weeks[0];
  const aA = auditWeek(wA);
  const aB = auditWeek(wB);
  const prios = draftMeso.priorities || {};
  const rtsCap = getRtsSafetyCap(draftMeso.budget_cap);

  const avgMuscles = {};
  MUSCLE_LANDMARKS.forEach(m => {
    avgMuscles[m.key] = Math.round(((aA.muscles[m.key] + aB.muscles[m.key]) / 2) * 10) / 10;
  });
  const avgRtsC = Math.round(((aA.rtsCentral + aB.rtsCentral) / 2) * 10) / 10;
  const avgRtsP = Math.round(((aA.rtsPeripheral + aB.rtsPeripheral) / 2) * 10) / 10;
  const avgSrpe = Math.round((aA.estSrpe + aB.estSrpe) / 2);
  const avgZ2 = Math.round((aA.z2Min + aB.z2Min) / 2);
  const avgHi = Math.round((aA.hiMin + aB.hiMin) / 2);

  const daySummaries = [];
  const dayMax = [];
  for (let i = 0; i < 7; i++) {
    const mods = blueprint[i].modules;
    const sum = summarizeDayModules(mods);
    const d1 = aA.dayAudits[i], d2 = aB.dayAudits[i];
    const m = {};
    MUSCLE_LANDMARKS.forEach(ml => { m[ml.key] = Math.max(d1.muscles[ml.key], d2.muscles[ml.key]); });
    const avgDayC = Math.round(((d1.rtsCentral + d2.rtsCentral) / 2) * 10) / 10;
    const mergedItems = {};
    [...d1.itemContribs, ...d2.itemContribs].forEach(it => {
      if (!mergedItems[it.id]) mergedItems[it.id] = { id: it.id, name: it.name, cs: 0, cnt: 0 };
      mergedItems[it.id].cs += it.cs;
      mergedItems[it.id].cnt += 1;
    });
    const topItems = Object.values(mergedItems)
      .map(x => ({ id: x.id, name: x.name, cs: Math.round((x.cs / 2) * 10) / 10 }))
      .sort((a, b) => b.cs - a.cs);

    daySummaries.push({
      idx: i, day: WEEKDAY_NAMES[i], modules: mods, sum,
      title: sum.title, avgC: avgDayC, topItems
    });
    dayMax.push({
      muscles: m,
      rtsCentral: Math.max(d1.rtsCentral, d2.rtsCentral),
      axial: Math.max(d1.axial, d2.axial),
      gripStress: Math.max(d1.gripStress, d2.gripStress),
      z2Min: Math.max(d1.z2Min, d2.z2Min),
      hiMin: Math.max(d1.hiMin, d2.hiMin),
      hasStrengthWork: d1.hasStrengthWork || d2.hasStrengthWork || sum.hasStrength,
      hasTendonWork: d1.hasTendonWork || d2.hasTendonWork || sum.hasTendon,
      hasClimbPeak: d1.hasClimbPeak || d2.hasClimbPeak || sum.hasClimbPeak
    });
  }

  const traceMuscleSources = (mKey) => {
    const rows = [];
    for (let i = 0; i < 7; i++) {
      const avgV = Math.round(((aA.dayAudits[i].muscles[mKey] + aB.dayAudits[i].muscles[mKey]) / 2) * 10) / 10;
      if (avgV > 0.3) rows.push({ day: WEEKDAY_NAMES[i], title: daySummaries[i].title, v: avgV });
    }
    rows.sort((a, b) => b.v - a.v);
    return rows.slice(0, 3).map(r => `${r.day}·${r.title}(${r.v}组)`).join(" + ");
  };

  // ---------- AXIS 1: 48h Recovery, Same-Day Cardio Interference & Consecutive CNS ----------
  for (let i = 0; i < 7; i++) {
    const j = (i + 1) % 7;
    const da = dayMax[i], db = dayMax[j];
    const dNameA = WEEKDAY_NAMES[i], dNameB = WEEKDAY_NAMES[j];
    const modsA = blueprint[i].modules, modsB = blueprint[j].modules;
    const lowerA = da.muscles.quads + da.muscles.post;
    const lowerB = db.muscles.quads + db.muscles.post;

    if (lowerA >= 5 && lowerB >= 5) {
      pushErr(`🔴 48h恢复冲突（${dNameA} → ${dNameB}）：连续两天高负荷轰炸下肢（${lowerA.toFixed(0)}组 → ${lowerB.toFixed(0)}组）`,
        `定位：${dNameA}(${daySummaries[i].title}) 与 ${dNameB}(${daySummaries[j].title}) 中间需至少隔 1 天`);
      markDay(i, 2, `与${dNameB}连续练下肢(<48h)`);
      markDay(j, 2, `与${dNameA}连续练下肢(<48h)`);
    }
    if (da.muscles.chest >= 3 && db.muscles.chest >= 3) {
      pushErr(`🔴 48h恢复冲突（${dNameA} → ${dNameB}）：胸大肌连续两天承压（${da.muscles.chest}组 → ${db.muscles.chest}组）`,
        `定位：${dNameA}(${daySummaries[i].title}) 与 ${dNameB}(${daySummaries[j].title}) 需隔开至少 48h`);
      markDay(i, 2, `与${dNameB}连续练胸(<48h)`);
      markDay(j, 2, `与${dNameA}连续练胸(<48h)`);
    }
    if (da.muscles.back >= 4 && db.muscles.back >= 4) {
      pushErr(`🔴 48h恢复冲突（${dNameA} → ${dNameB}）：背部/拉力肌群连续两天高载（${da.muscles.back}组 → ${db.muscles.back}组）`,
        `定位：${dNameA}(${daySummaries[i].title}) → ${dNameB}(${daySummaries[j].title}) 易诱发背阔肌劳损与肘痛`);
      markDay(i, 2, `与${dNameB}连续练背(<48h)`);
      markDay(j, 2, `与${dNameA}连续练背(<48h)`);
    }
    // Cross-day Back/Pull <-> Climbing/Hangboard Interference (Bidirectional!)
    const isPullStrA = modsA.some(m => ["upper_pull", "upper_ab", "full_body"].includes(m));
    const isPullStrB = modsB.some(m => ["upper_pull", "upper_ab", "full_body"].includes(m));
    const isPeakClimbA = modsA.some(m => ["climb_peak", "hang_max"].includes(m));
    const isPeakClimbB = modsB.some(m => ["climb_peak", "hang_max"].includes(m));
    const isTechClimbA = modsA.includes("climb_tech");
    const isTechClimbB = modsB.includes("climb_tech");

    if ((isPullStrA && isPeakClimbB) || (isPeakClimbA && isPullStrB)) {
      pushErr(`🔴 拉背↔巅峰攀岩冲突（${dNameA} → ${dNameB}）：背部/前臂屈肌未满 48h 即衔接巅峰抱石/极限指力`,
        `定位：${dNameA}(${daySummaries[i].title}) → ${dNameB}(${daySummaries[j].title}) 会导致背阔肌与指屈肌双重疲劳、滑轮代偿高危，请至少隔开 1 天`);
      markDay(i, 2, `与${dNameB}拉背/攀岩冲突`);
      markDay(j, 2, `与${dNameA}拉背/攀岩冲突`);
    } else if ((isPullStrA && isTechClimbB) || (isTechClimbA && isPullStrB)) {
      pushWarn(`🟡 拉背↔抱石衔接提示（${dNameA} → ${dNameB}）：背部/前臂拉力未满 48h 修复即上墙抱石`,
        `定位：${dNameA}(${daySummaries[i].title}) → ${dNameB}(${daySummaries[j].title}) — 建议隔开 1 天，若必须连排请严格限制为平衡板脚法局且禁用死扣点`);
      markDay(j, 1, `紧邻${dNameA}背部拉力(<48h)`);
    }
    if (da.muscles.shoulder >= 4 && db.muscles.shoulder >= 4) {
      pushWarn(`🟡 肩部连续负荷（${dNameA} → ${dNameB}）：三角肌/肩袖连续两天受载（${da.muscles.shoulder}组 → ${db.muscles.shoulder}组）`,
        `定位：${dNameA}(${daySummaries[i].title}) → ${dNameB}(${daySummaries[j].title})`);
      markDay(j, 1, `肩部连续两天受载`);
    }
    if (da.axial >= 15 && db.axial >= 15) {
      pushErr(`🔴 脊柱轴向过载（${dNameA} → ${dNameB}）：连续两天大重量杠铃轴向压迫脊柱`,
        `定位：${dNameA} 轴向负荷 ${da.axial} → ${dNameB} 轴向负荷 ${db.axial}`);
      markDay(j, 2, `脊柱连续高轴向负荷`);
    }
    if (da.hasClimbPeak && db.hasClimbPeak) {
      pushErr(`🔴 手指滑轮高危（${dNameA} → ${dNameB}）：连续两天巅峰抱石/极限指力，A2/A4 滑轮无 48h 修复期`,
        `定位：请将 ${dNameA} 或 ${dNameB} 的巅峰抱石/极限挂板移开至少 1 天`);
      markDay(i, 2, `滑轮背靠背超载`);
      markDay(j, 2, `滑轮背靠背超载`);
    }
    MUSCLE_LANDMARKS.forEach(ml => {
      if (da.muscles[ml.key] > 12) {
        pushWarn(`🟡 单日垃圾容量预警（${dNameA}）：${ml.label}单次高达 ${da.muscles[ml.key]} 组（>12组边际收益剧降）`,
          `建议：拆分到每周 2 次训练日，避免单日堆积`);
        markDay(i, 1, `${ml.label.split(" ")[0]}单次>12组`);
      }
    });
    // Check same-day Zone 2 + Zone 4/5 stacking!
    const hasZ2Mod = modsA.some(m => TRAINING_MODULES[m]?.z2);
    const hasHiitMod = modsA.some(m => TRAINING_MODULES[m]?.hiit);
    if ((da.z2Min >= 25 && da.hiMin >= 10) || (hasZ2Mod && hasHiitMod)) {
      pushErr(`🔴 心肺干扰冲突（${dNameA}）：同一天叠加了 Zone 2 与 Zone 4/5 高强心肺模块`,
        `定位：请删除 ${dNameA} 中的其中一个心肺模块，将 Z2 与 Z4/Z5 拆到不同日期`);
      markDay(i, 2, `Z2与Z4/5同日冲突`);
    }
    // Check single-day overloading (> 5 stacked non-rest modules)
    const activeMods = modsA.filter(m => !TRAINING_MODULES[m]?.rest);
    if (activeMods.length >= 5) {
      pushWarn(`🟡 单日模块堆积过多（${dNameA}）：叠加了 ${activeMods.length} 个训练模块，单次耗时较长`,
        `建议拆分为 AM/PM 两练或将部分辅项移至其他日`);
      markDay(i, 1, `单日叠加${activeMods.length}模块`);
    }
  }

  for (let i = 0; i < 7; i++) {
    if (dayMax[i].rtsCentral >= 3.2 && dayMax[(i + 1) % 7].rtsCentral >= 3.2 && dayMax[(i + 2) % 7].rtsCentral >= 3.2) {
      pushErr(`🔴 中枢连续轰炸（${WEEKDAY_NAMES[i]}–${WEEKDAY_NAMES[(i + 2) % 7]}）：连续 3 天高 CNS 强度`,
        `定位：${WEEKDAY_NAMES[i]}(${daySummaries[i].avgC}) → ${WEEKDAY_NAMES[(i+1)%7]}(${daySummaries[(i+1)%7].avgC}) → ${WEEKDAY_NAMES[(i+2)%7]}(${daySummaries[(i+2)%7].avgC})，请在中间插入恢复/休息日`);
      markDay((i + 1) % 7, 2, `连续3天高CNS`);
    }
  }

  // ---------- AXIS 2: Full-Week Muscle Volume Landmarks (MV Floor & MRV Ceiling) ----------
  const muscleStatus = {};
  MUSCLE_LANDMARKS.forEach(ml => {
    const v = avgMuscles[ml.key];
    const peakV = Math.max(aA.muscles[ml.key], aB.muscles[ml.key]);
    const srcTxt = traceMuscleSources(ml.key);
    if (v === 0 && ml.key !== "core") {
      pushErr(`🔴 部位完全缺失：${ml.label}全周 0 组（最低维持底线 MV 需 ≥${ml.mv} 组）`,
        `建议：在步骤 3 为某一天添加对应部位模块（或点右上角「一键智能优化」）`);
      muscleStatus[ml.key] = "err_low";
    } else if (v < ml.mv) {
      pushErr(`🔴 部位容量不足（<MV）：${ml.label}全周仅 ${v} 组，低于最低维持底线 MV（${ml.mv} 组）`,
        srcTxt ? `当前来源：${srcTxt} — 建议增加对应模块或提升该体系配额` : `当前无有效来源日`);
      muscleStatus[ml.key] = "err_low";
    } else if (peakV > ml.mrv) {
      pushErr(`🔴 部位容量超限（>MRV）：${ml.label}峰值周高达 ${peakV} 组，突破上限 MRV（${ml.mrv} 组）`,
        `主要来源：${srcTxt} — 建议删减对应模块或下调相关配额`);
      muscleStatus[ml.key] = "err_high";
    } else if (v > ml.mav + 2) {
      pushWarn(t(`🟡 逼近 MRV 高压区：${ml.label}全周 ${v} 组（MAV ${ml.mav} / MRV ${ml.mrv}）`, `🟡 Approaching MRV: ${lmLabel(ml)} at ${v} sets/wk (MAV ${ml.mav} / MRV ${ml.mrv})`),
        t(`主要来源：${srcTxt} — 请严密监控 VBT 掉速与酸痛`, `Monitor VBT velocity loss & soreness closely.`));
      muscleStatus[ml.key] = "warn";
    } else {
      muscleStatus[ml.key] = "ok";
    }
  });

  const lowerTotal = Math.round((avgMuscles.quads + avgMuscles.post) * 10) / 10;
  const upperTotal = Math.round((avgMuscles.chest + avgMuscles.back + avgMuscles.shoulder) * 10) / 10;
  const lowerDayCnt = blueprint.filter(s => s.modules.some(m => TRAINING_MODULES[m]?.lower)).length;
  if (lowerDayCnt >= 3) {
    pushErr(`🔴 下肢频次严重超标：一周安排了 ${lowerDayCnt} 天大重量下肢模块（下肢合计 ${lowerTotal} 组）`,
      `建议：混合攀岩运动员每周保留 1–2 天下肢模块即可`);
    blueprint.forEach((s, i) => { if (s.modules.some(m => TRAINING_MODULES[m]?.lower)) markDay(i, 2, `全周下肢频次超标(${lowerDayCnt}天)`); });
  } else if (lowerTotal > 22 && Number(prios.climbing || 1) >= 4) {
    pushWarn(`🟡 攀岩双腿过载警告：下肢周总有效组数高达 ${lowerTotal} 组`, `易造成抱石时双腿沉重`);
  }

  // ---------- AXIS 3: Structural Balance ----------
  if (lowerTotal >= 10 && upperTotal < lowerTotal * 0.45) {
    pushErr(`🔴 上下肢比例严重畸形：下肢周总组数（${lowerTotal} 组）远超上肢总和（${upperTotal} 组）`,
      `建议：删减 1 个下肢模块，增加上肢推/拉或推拉综合模块`);
  } else if (upperTotal >= 18 && lowerTotal < upperTotal * 0.18) {
    pushWarn(`🟡 上重下轻失衡：上肢总容量（${upperTotal} 组）远高于下肢（${lowerTotal} 组）`);
  }
  const pushVol = Math.round((avgMuscles.chest + avgMuscles.shoulder * 0.7) * 10) / 10;
  const pullVol = avgMuscles.back;
  if (pushVol >= 5 && pullVol >= 3) {
    const ratio = +(pushVol / pullVol).toFixed(2);
    if (ratio > 1.85) pushWarn(t(`🟡 推拉比例失衡（推:拉 = ${ratio}:1）：推力偏多而背部/拉力偏少`, `🟡 Push:Pull Ratio Imbalance (${ratio}:1) — pushing exceeds pulling volume.`));
    else if (ratio < 0.42) pushWarn(t(`🟡 推拉比例失衡（推:拉 = ${ratio}:1）：攀岩与拉背远超推力，注意保留卧推/OHP/肩袖外旋`, `🟡 Push:Pull Ratio Imbalance (${ratio}:1) — climbing/pulling exceeds pushing; keep Bench/OHP/Cuff.`));
  }

  // ---------- AXIS 4: Horizontal Priorities vs Vertical Blueprint Consistency ----------
  const climbDays = blueprint.filter(s => s.modules.some(m => TRAINING_MODULES[m]?.climb)).length;
  const climbPeakDays = blueprint.filter(s => s.modules.some(m => TRAINING_MODULES[m]?.climbPeak)).length;
  const strengthDays = blueprint.filter(s => s.modules.some(m => TRAINING_MODULES[m]?.strength && m !== "bone_plyo" && m !== "hang_max")).length;

  if (Number(prios.climbing) >= 6 && climbPeakDays === 0) {
    pushErr(`🔴 配额与排班脱节：「攀岩与指力」配额设为 ${prios.climbing}/10，但本周未添加「🏔️ 巅峰抱石」或「🪵 20mm极限挂板」模块`,
      `建议：在周六等岩馆日添加「🏔️ 巅峰抱石」，或将攀岩配额调至 ≤5`);
  } else if (Number(prios.climbing) >= 2 && climbDays === 0) {
    pushErr(`🔴 配额与排班脱节：「攀岩与指力」配额为 ${prios.climbing}/10，但一周 0 天攀岩`,
      `建议：在步骤 3 至少为 1 天添加抱石模块`);
  }
  if (Number(prios.hypertrophy) >= 7 && (avgMuscles.chest < 8 || avgMuscles.back < 8)) {
    pushWarn(`🟡 增肌目标未兑现：「纯增肌」配额 ${prios.hypertrophy}/10，但胸(${avgMuscles.chest}组)/背(${avgMuscles.back}组)未达 MEV–MAV 黄金区`,
      `建议：增加「💥 上肢推」/「🪝 上肢拉」模块或载入「🦍 推拉腿增肌」模板`);
  }
  if (Number(prios.vbt) >= 7 && strengthDays < 2) {
    pushErr(`🔴 VBT 配额未落地：「VBT 绝对力量」配额设为 ${prios.vbt}/10，但一周力量日不足 2 天`,
      `建议：在步骤 3 至少为 2 天添加力量模块`);
  }
  if (Number(prios.cardio) >= 6 && avgHi === 0) {
    pushWarn(t(`🟡 高强心肺未落地：「心肺 Z2/4/5」配额 ${prios.cardio}/10，但本周未添加任何 Zone 4 / Zone 5 模块`, `🟡 High-Intensity Cardio Missing: Cardio quota is ${prios.cardio}/10 but 0 Zone 4/5 modules scheduled`),
      t(`建议：在上肢日或独立日点「＋ 添加模块」加入「🚣 Zone 4」或「🔥 Zone 5」`, `Add Zone 4 or Zone 5 under ❤️ Cardio on an upper or standalone day.`));
  }
  if (avgHi > 0 && avgZ2 + avgHi > 0) {
    const z2Ratio = Math.round((avgZ2 / (avgZ2 + avgHi)) * 100);
    if (z2Ratio < 65) pushWarn(t(`🟡 违背 80/20 极化心肺原则：当前 Zone 2 仅占总心肺时长的 ${z2Ratio}%`, `🟡 80/20 Polarization Alert: Zone 2 is only ${z2Ratio}% of total cardio time (target ≥75%).`));
  }
  const avgBoneLow = Math.round((aA.boneLowerContacts + aB.boneLowerContacts) / 2);
  const avgBoneUp  = Math.round((aA.boneUpperContacts + aB.boneUpperContacts) / 2);
  if (Number(prios.bone) >= 5 && avgBoneLow > 0 && avgBoneUp === 0) {
    pushWarn(t(`🟡 骨密度靶点盲区（缺上肢）：「骨密度」配额 ${prios.bone}/10，但本周仅含下肢冲击 (${avgBoneLow}次) 而上肢冲击为 0`, `🟡 Bone Target Gap (Missing Upper Body): Bone quota is ${prios.bone}/10, but week has ${avgBoneLow} lower impacts and 0 upper impacts`),
      t(`骨骼重塑遵循局部特异性：建议在上肢/推日点「🛡️ ATG/肌腱 → ＋ 上肢骨密度/PAP」补齐桡骨远端/肱骨高应变率刺激`, `Bone remodeling is site-specific: add "🦴 Upper Bone/PAP" under 🛡️ ATG/Bone on an upper/push day for radius & humerus loading.`));
  } else if (Number(prios.bone) >= 5 && avgBoneUp > 0 && avgBoneLow === 0) {
    pushWarn(t(`🟡 骨密度靶点盲区（缺下肢）：本周仅含上肢骨冲击 (${avgBoneUp}次) 而下肢冲击为 0`, `🟡 Bone Target Gap (Missing Lower Body): Week has ${avgBoneUp} upper impacts and 0 lower impacts`),
      t(`建议在下肢日或恢复日添加「🦴 下肢骨密度/PAP」或「⚡ Pogo 弹性小跳」`, `Add "🦴 Lower Bone/PAP" or "⚡ Pogo Hops" on a lower or recovery day.`));
  }

  // ---------- AXIS 5: Systemic RTS Overload (With Exact Day + Exercise Traceability!) ----------
  const restDays = blueprint.filter(s => summarizeDayModules(s.modules).isRest).length;
  if (restDays === 0) {
    pushErr(`🔴 全周零恢复日：7 天全部排满训练，缺少普拉提/主动恢复/休息日`,
      `建议：至少留出 1–2 天只放普拉提 / 40% 悬垂 / NSDR 或留空`);
  }
  const topCnsDays = [...daySummaries].sort((a, b) => b.avgC - a.avgC).filter(d => d.avgC >= 1.5);
  const allItemCns = [];
  daySummaries.forEach(ds => ds.topItems.slice(0, 2).forEach(it => { if (it.cs >= 1.0) allItemCns.push({ day: ds.day, name: it.name, cs: it.cs }); }));
  allItemCns.sort((a, b) => b.cs - a.cs);

  if (avgRtsC > rtsCap.err) {
    const topDaysStr = topCnsDays.slice(0, 3).map(d => `${d.day}·${d.title}(${d.avgC})`).join(" / ");
    const topExStr = allItemCns.slice(0, 4).map(x => `${x.day}·${x.name}(${x.cs})`).join("、");
    pushErr(
      `🔴 全周中枢负荷过载：当前周 RTS 中枢应力 ${avgRtsC}（当前槽位安全线 ≤ ${rtsCap.err}，超出 +${(avgRtsC - rtsCap.err).toFixed(1)}）`,
      `🔍 过载定位 → 最高负荷日：${topDaysStr} ｜ 核心耗能项：${topExStr}。点击「🛠️ 一键智能优化」可自动降载至安全线内。`
    );
    topCnsDays.slice(0, 2).forEach(d => markDay(d.idx, 2, `中枢负荷主力(${d.avgC})`));
  } else if (avgRtsC > rtsCap.warn) {
    const topDaysStr = topCnsDays.slice(0, 2).map(d => `${d.day}·${d.title}(${d.avgC})`).join(" / ");
    pushWarn(t(`🟡 高中枢负荷周：周 RTS 中枢应力 ${avgRtsC}（警戒线 ${rtsCap.warn} / 红线 ${rtsCap.err}）`, `🟡 High CNS Week: Weekly RTS Central Stress ${avgRtsC} (Warn ${rtsCap.warn} / Cap ${rtsCap.err})`),
      t(`主力日：${topDaysStr} — 请保证充足睡眠并开启末周 Deload`, `Prioritize sleep & keep Final-Week Deload enabled.`));
  }
  if (avgSrpe > 3400) {
    pushWarn(t(`🟡 周预估 Foster sRPE 偏高（${avgSrpe}），请监控 ACWR 防止超过 1.5 红线`, `🟡 High Weekly Est. Foster sRPE (${avgSrpe}) — monitor EWMA ACWR to stay below 1.5 ceiling.`));
  }

  // ---------- AXIS 6: Recovery Modality & Interference Conflicts ----------
  blueprint.forEach((slot, i) => {
    const sum = daySummaries[i].sum;
    const recs = slot.recovery || [];
    if ((sum.hasStrength || sum.hasTendon) && (recs.includes("cryo") || recs.includes("ice_bath"))) {
      pushErr(`🔴 恢复窗口冲突（${WEEKDAY_NAMES[i]}）：力量/肌腱重塑当天安排了「冰浴/Cryo」`,
        `定位：${WEEKDAY_NAMES[i]}（${sum.title}）后 4–6h 内极冷会钝化肌肥大与胶原合成，请改为桑拿/BEMER/气压靴，把 Cryo 移至恢复日`);
      markDay(i, 2, `力量日冲突: 避冰浴/Cryo`);
    }
    const nextIdx = (i + 1) % 7;
    if (slot.modules.some(m => TRAINING_MODULES[m]?.lower) && daySummaries[nextIdx].sum.hasClimbPeak) {
      pushWarn(`🟡 神经干扰提示（${WEEKDAY_NAMES[i]} → ${WEEKDAY_NAMES[nextIdx]}）：大重量下肢紧贴巅峰抱石`,
        `建议：硬拉强制助力带或中间隔开 1 天`);
      markDay(nextIdx, 1, `紧邻下肢大重量日`);
    }
    if (sum.hasHiit && daySummaries[nextIdx].sum.hasClimbPeak) {
      pushWarn(`🟡 糖原干扰提示（${WEEKDAY_NAMES[i]} → ${WEEKDAY_NAMES[nextIdx]}）：高强 Z4/5 紧贴巅峰抱石前一天`);
      markDay(i, 1, `紧贴巅峰抱石前一天`);
    }
  });

  // ---------- AXIS 7: Multi-Tissue Recovery Curve Pre-Session Readiness Gate ----------
  const recA = RecoveryEngine.simulateWeek(wA, blueprint, { applyAuto: false });
  const recB = RecoveryEngine.simulateWeek(wB, blueprint, { applyAuto: false });
  // Average pre-session readiness across A/B weeks for stable planning feedback
  const avgPreSession = recA.preSession.map((pa, idx) => {
    const pb = recB.preSession[idx];
    const row = {};
    RECOVERY_TISSUES.forEach(t => { row[t.key] = Math.round(((pa[t.key] + pb[t.key]) / 2) * 10) / 10; });
    return row;
  });

  // Surface severe curve-trough collisions (when pre-session readiness < threshold on a demanded tissue)
  const seenCol = new Set();
  [...recA.collisions, ...recB.collisions].forEach(col => {
    const ck = `${col.dayIdx}_${col.tissueKey}`;
    if (seenCol.has(ck)) return;
    seenCol.add(ck);
    const dName = WEEKDAY_NAMES[col.dayIdx];
    const prevName = WEEKDAY_NAMES[col.causeDay];
    const preVal = avgPreSession[col.dayIdx][col.tissueKey];
    if (col.severity === 2 && preVal < 72) {
      pushErr(`🔴 恢复曲线谷底碰撞（${dName}）：开练前「${col.label}」准备度仅 ${preVal}%（处于 ${prevName} 后的延迟恢复谷底）`,
        `曲线建议：在 ${prevName} 与 ${dName} 之间拉开 48h，或在 ${prevName} 加入桑拿/BEMER/Compex/漂浮加速恢复`);
      markDay(col.dayIdx, 2, `${col.label.slice(2,6)}准备度仅${preVal}%`);
    } else if (preVal < 78) {
      pushWarn(`🟡 恢复曲线偏低提示（${dName}）：开练前「${col.label}」准备度 ${preVal}%（尚未回到 80%+ 满血区）`,
        `提示：受 ${prevName} 残留疲劳影响，建议控制组数或增加恢复手段，可在「📈 恢复曲线看板」查看细节`);
      markDay(col.dayIdx, 1, `${col.label.slice(2,6)}准备度${preVal}%`);
    }
  });

  return {
    errors, warnings, dayLevel, dayNotes, daySummaries, rtsCap,
    avgMuscles, muscleStatus, avgRtsC, avgRtsP, avgSrpe, avgZ2, avgHi,
    lowerTotal, upperTotal, pushVol, pullVol, previewMeso: sim,
    recoveryA: recA, recoveryB: recB, avgPreSession
  };
}

/* =========================================================
   API & BOOTSTRAP
   ========================================================= */
async function apiFetch(url, opts = {}) {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...opts });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/* =========================================================
   STEP 2: OFFLINE PWA CACHE + OUTBOX SYNC ENGINE & POCKET GYM MODE (v5.0)
   ========================================================= */
const CACHE_KEY_BOOT = "apex_bootstrap_cache_v5";
const CACHE_KEY_OUTBOX = "apex_sync_outbox_v5";

const SyncEngine = {
  lanUrl: "",
  lastSyncAt: "",
  flushing: false,

  loadOutbox() {
    try {
      const ob = JSON.parse(studioStorage.getItem(CACHE_KEY_OUTBOX) || "null");
      if (ob && typeof ob === "object") {
        return {
          mesocycle: ob.mesocycle || null,
          profile: ob.profile || null,
          session_state: ob.session_state || null,
          logs: Array.isArray(ob.logs) ? ob.logs : []
        };
      }
    } catch {}
    return { mesocycle: null, profile: null, session_state: null, logs: [] };
  },

  saveOutbox(ob) {
    studioStorage.setItem(CACHE_KEY_OUTBOX, JSON.stringify(ob));
    this.updateStatusBadge();
  },

  pendingCount() {
    const ob = this.loadOutbox();
    return (ob.mesocycle ? 1 : 0) + (ob.profile ? 1 : 0) + (ob.session_state ? 1 : 0) + ob.logs.length;
  },

  queueSessionState(ss) {
    const ob = this.loadOutbox();
    ob.session_state = ss;
    this.saveOutbox(ob);
  },

  queueMesocycle(meso) {
    const ob = this.loadOutbox();
    ob.mesocycle = meso;
    this.saveOutbox(ob);
  },

  queueProfile(profile) {
    const ob = this.loadOutbox();
    ob.profile = profile;
    this.saveOutbox(ob);
  },

  queueLog(logItem) {
    const ob = this.loadOutbox();
    ob.logs = ob.logs.filter(l => l.log_id !== logItem.log_id);
    ob.logs.unshift(logItem);
    this.saveOutbox(ob);
  },

  allLanUrls: [],

  async saveBootstrapCache(data) {
    const payload = {
      saved_at: localStamp(),
      profile: data.profile,
      exercises: data.exercises,
      schedules: data.schedules,
      mesocycle: data.mesocycle,
      logs: data.logs,
      session_state: data.session_state || { checked: APP.checked, telemetry: APP.telemetry, auto: APP.auto },
      meta: data.meta || {}
    };
    // 1. Primary: CacheStorage API (50MB+ quota on iOS Safari -> holds all 1,346 exercises cleanly!)
    try {
      if ("caches" in window) {
        const c = await caches.open("apex-api-cache-v7-0-0");
        await c.put("/__offline_bootstrap.json", new Response(JSON.stringify(payload), {
          headers: { "Content-Type": "application/json" }
        }));
      }
    } catch {}
    // 2. Secondary compact localStorage backup (all core exercises + referenced active exercises -> ~250KB, never exceeds 5MB!)
    try {
      const refIds = new Set();
      (data.mesocycle?.weeks || []).forEach(w => (w.days || []).forEach(d => (d.items || []).forEach(it => refIds.add(it.ex_id))));
      const compactEx = (data.exercises || []).filter(e => e.tier !== "extended" || refIds.has(e.id));
      studioStorage.setItem(CACHE_KEY_BOOT, JSON.stringify({ ...payload, exercises: compactEx, _compact: true }));
    } catch {}
  },

  async loadBootstrapCache() {
    try {
      if ("caches" in window) {
        const c = await caches.open("apex-api-cache-v7-0-0");
        const match = await c.match("/__offline_bootstrap.json");
        if (match) return await match.json();
      }
    } catch {}
    try {
      return JSON.parse(studioStorage.getItem(CACHE_KEY_BOOT) || "null");
    } catch {
      return null;
    }
  },

  updateStatusBadge() {
    const dot = document.getElementById("statusDot");
    const txt = document.getElementById("statusText");
    if (!dot || !txt) return;
    const pend = this.pendingCount();
    const v2Tag = APP.schemaV2MigratedCount >= Math.max(1, Math.floor(APP.exercises.length * 0.9)) ? "v2" : "v1";
    if (isStandalone()) {
      dot.classList.remove("offline");
      dot.style.background = "var(--cyan)";
      const glbTag = (window.__APEX_GLB_B64__ && window.__APEX_GLB_B64__.length > 64) ? "+GLB" : "";
      txt.textContent = t(`📱 独立离线OS (${APP.exercises.length}库${glbTag}) · 📤回传`, `📱 Offline OS (${APP.exercises.length}${glbTag}) · Sync`);
      const mainBtn = document.getElementById("btnOfflineExportOrSync");
      if (mainBtn) mainBtn.textContent = t("📤 导出修改回传电脑 (.json)", "📤 Export Sync (.json)");
      return;
    }
    const mainBtn = document.getElementById("btnOfflineExportOrSync");
    if (mainBtn) mainBtn.textContent = t("📦 导出离线OS (.html)", "📦 Export Offline OS (.html)");
    if (APP.online) {
      dot.classList.remove("offline");
      dot.style.background = "";
      txt.textContent = pend > 0
        ? `同步中 (${pend}待传)`
        : `已连 · ${APP.exercises.length}动作(${v2Tag})`;
    } else {
      dot.classList.add("offline");
      dot.style.background = "";
      txt.textContent = pend > 0
        ? `离线随身 · 📦${pend}待同步`
        : `离线随身 · ${APP.exercises.length}缓存`;
    }
  },

  async flushOutbox(silent = true) {
    if (this.flushing) return false;
    const ob = this.loadOutbox();
    const count = (ob.mesocycle ? 1 : 0) + (ob.profile ? 1 : 0) + (ob.session_state ? 1 : 0) + ob.logs.length;
    if (count === 0) return true;

    this.flushing = true;
    try {
      const res = await apiFetch("/api/sync/flush", {
        method: "POST",
        body: JSON.stringify(ob)
      });
      APP.online = true;
      studioStorage.removeItem(CACHE_KEY_OUTBOX);
      if (Array.isArray(res.logs)) APP.logs = res.logs;
      if (res.mesocycle && res.mesocycle.weeks) APP.mesocycle = res.mesocycle;
      if (res.profile && res.profile.bw) APP.profile = res.profile;
      if (res.session_state && typeof res.session_state === "object") {
        APP.checked = { ...APP.checked, ...(res.session_state.checked || {}) };
        APP.telemetry = { ...APP.telemetry, ...(res.session_state.telemetry || {}) };
        if (res.session_state.auto) APP.auto = { ...APP.auto, ...res.session_state.auto };
        studioStorage.setItem("apex_checked_v4", JSON.stringify(APP.checked));
        studioStorage.setItem("apex_telem_v4", JSON.stringify(APP.telemetry));
      }
      this.lastSyncAt = new Date().toLocaleTimeString();
      this.updateStatusBadge();
      if (!silent) toast(`🔄 已将 ${count} 项离线训练记录同步回电脑硬盘！`);
      return true;
    } catch {
      APP.online = false;
      this.updateStatusBadge();
      if (!silent) toast("⚠️ 当前仍处于离线/岩馆弱网，记录已安全保存在本机队列");
      return false;
    } finally {
      this.flushing = false;
    }
  },

  async heartbeat() {
    if (isStandalone()) return;
    try {
      const ping = await apiFetch("/api/ping");
      const wasOffline = !APP.online;
      APP.online = true;
      if (ping.lan_url) this.lanUrl = ping.lan_url;
      if (Array.isArray(ping.all_lan_urls)) this.allLanUrls = ping.all_lan_urls;
      if (this.pendingCount() > 0) {
        await this.flushOutbox(false);
        renderAll();
      } else {
        // Pull fresh server state so PC <-> iPhone stay 100% synced!
        try {
          const fresh = await apiFetch("/api/bootstrap");
          if (fresh.mesocycle && fresh.mesocycle.weeks) {
            APP.mesocycle = fresh.mesocycle;
            APP.mesocycle.blueprint = normalizeBlueprint(APP.mesocycle.blueprint);
          }
          if (fresh.session_state) {
            APP.checked = fresh.session_state.checked || {};
            APP.telemetry = fresh.session_state.telemetry || {};
            if (fresh.session_state.auto) { APP.auto = { ...APP.auto, ...fresh.session_state.auto }; syncAutoregControlsUI(); }
            studioStorage.setItem("apex_checked_v4", JSON.stringify(APP.checked));
            studioStorage.setItem("apex_telem_v4", JSON.stringify(APP.telemetry));
          }
          if (Array.isArray(fresh.logs)) APP.logs = fresh.logs;
          if (fresh.profile && fresh.profile.bw) APP.profile = fresh.profile;
          renderSchedule();
        } catch {}
        if (wasOffline) this.updateStatusBadge();
      }
    } catch {
      if (APP.online) {
        APP.online = false;
        this.updateStatusBadge();
      }
    }
  }
};

function onPrimaryOfflineBtn() {
  if (isStandalone()) openStandaloneSyncModal();
  else openPocketExportModal();
}

function openStandaloneSyncModal() {
  const sa = window.__APEX_STANDALONE__ || {};
  const payload = StandaloneStore.buildFullSyncPayload();
  const customCnt = (payload.custom_exercises || []).length;
  const setsCnt = Object.keys(APP.telemetry || {}).length;
  const lanUrl = (sa.lan_url || "").replace(/\/+$/, "");
  const glbOn = !!(window.__APEX_GLB_B64__ && window.__APEX_GLB_B64__.length > 64);
  const mediaCnt = Object.keys(sa.media || {}).length;

  document.getElementById("syncModalBody").innerHTML = `
    <div class="metric-box" style="border-color:rgba(56,189,248,0.5);">
      <div style="font-size:12px; color:var(--cyan); font-weight:700; margin-bottom:5px;">${t("📱 当前运行于：单文件全功能离线 OS (v7.0)", "📱 Running: Single-File Full Offline OS (v7.0)")}</div>
      <div style="font-size:11.5px; color:var(--muted); line-height:1.6;">
        • ${t("已内置完整动作库：", "Built-in Full Library: ")}<strong style="color:var(--text);">${APP.exercises.length} ${t("条", "exercises")}</strong>${t("（114核心 + 100核验3D + 全库检索/换动作）", " (114 Core + 100 Verified 3D + Full Search/Swap)")}<br/>
        • ${t("3D 模型状态：", "3D Model: ")}<strong style="color:${glbOn ? "#6ee7b7" : "#7dd3fc"};">${glbOn ? t("🧬 已内嵌 Z-Anatomy 医疗解剖 GLB", "🧬 Embedded Z-Anatomy Medical GLB") : t("🗿 内置程序化雕塑/拟真人体 3D", "🗿 Built-in Procedural 3D Mannequin")}</strong> · ${t("内嵌GIF：", "Embedded GIFs: ")}<strong style="color:var(--text);">${mediaCnt}</strong><br/>
        • ${t(
            `手机上修改的所有 <strong>排班计划 / PR / 打卡逐组 (${setsCnt}项) / 训练日志 (${APP.logs.length}天)${customCnt ? ` / 自定义动作 (${customCnt}项)` : ""}</strong> 可通过工作台顶部查看保存状态。`,
            `All edits to <strong>Schedule / PRs / Per-Set Logs (${setsCnt}) / History (${APP.logs.length} days)${customCnt ? ` / Custom Exercises (${customCnt})` : ""}</strong> are tracked by the save status above.`
          )}
      </div>
    </div>

    <div class="metric-box" style="border-color:rgba(16,185,129,0.5);">
      <div style="font-size:12px; color:var(--emerald); font-weight:700; margin-bottom:8px;">${t("📤 导出全部修改回传电脑（电脑端可勾选合并：计划 / PR / 日志）", "📤 Export Changes Back to PC (Selective Checkbox Merge: Plan / PR / Logs)")}</div>
      <div style="display:flex; flex-wrap:wrap; gap:8px;">
        <button type="button" class="btn btn-primary" onclick="downloadFullSyncJson()">${t("⬇️ 下载同步包 (.json)", "⬇️ Download Sync (.json)")}</button>
        <button type="button" class="btn btn-emerald" onclick="copyFullSyncJson()">${t("📋 复制同步 JSON（发微信）", "📋 Copy Sync JSON")}</button>
        ${lanUrl ? `<button type="button" class="btn btn-amber" onclick="pushFullSyncToLan('${lanUrl}')">${t("🚀 Wi-Fi直连回传电脑", "🚀 Push to PC over Wi-Fi")}</button>` : ""}
      </div>
      <div style="font-size:11px; color:var(--muted); margin-top:7px;">
        ${t("提示：在电脑端打开 APEX OS → 点击「📥 导入同步包」→ 粘贴或选文件，即可在弹窗里勾选合并【周期计划 / PR / 日志】。", "Tip: Open APEX OS on PC → click '📥 Import Sync Pack' → pick file or paste JSON to selectively merge Plan / PR / Logs.")}
      </div>
    </div>

    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-top:2px;">
      <button type="button" class="btn btn-sm btn-danger" onclick="resetStandaloneToSnapshot()">${t("🔄 恢复为此HTML导出时的初始快照", "🔄 Reset to Exported Snapshot")}</button>
      <button type="button" class="btn" onclick="closeSyncModal()">${t("关闭", "Close")}</button>
    </div>
  `;
  document.getElementById("syncModalBackdrop").classList.add("open");
}

function downloadFullSyncJson() {
  const payload = StandaloneStore.buildFullSyncPayload();
  const str = JSON.stringify(payload, null, 2);
  const blob = new Blob([str], { type: "application/json;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `APEX_OS_Sync_${isoDate(new Date())}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  toast("✅ 已下载完整同步包（含计划/PR/日志/逐组）！");
}

function copyFullSyncJson() {
  const str = JSON.stringify(StandaloneStore.buildFullSyncPayload());
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(str)
      .then(() => toast("✅ 已复制同步 JSON！发到微信/电脑端粘贴导入即可"))
      .catch(() => fallbackCopySync(str));
  } else {
    fallbackCopySync(str);
  }
}

function fallbackCopySync(str) {
  const ta = document.createElement("textarea");
  ta.value = str;
  ta.style.position = "fixed"; ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand("copy"); toast("✅ 已复制同步 JSON 文本！"); }
  catch { toast("⚠️ 复制受限，请点「⬇️ 下载同步包 (.json)」"); }
  ta.remove();
}

async function pushFullSyncToLan(lanUrl) {
  const payload = StandaloneStore.buildFullSyncPayload();
  toast("🚀 正在尝试直连电脑端回传...");
  try {
    const res = await fetch(`${lanUrl}/api/import_pocket_result`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        payload,
        merge_options: { mesocycle: true, profile: true, logs: true, session_state: true, custom_exercises: true }
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    toast(`🎉 Wi-Fi 直连回传成功！已同步计划/PR 与 ${data.logs_imported || 0} 条日志`);
  } catch (e) {
    toast("⚠️ 未连上电脑局域网（正常，离开家可用「下载/复制 .json」回传）");
  }
}

async function resetStandaloneToSnapshot() {
  if (!await studioConfirm("确认清除手机端本地修改，恢复为此 HTML 导出时的初始状态吗？（建议先点上方导出备份）")) return;
  StandaloneStore.clearAllEdits();
  parent.postMessage({type:"motion-reset"}, "*");
}

async function openSyncModal() {
  if (isStandalone()) return openStandaloneSyncModal();
  const pend = SyncEngine.pendingCount();
  const lan = SyncEngine.lanUrl || window.location.origin;
  const altUrls = (SyncEngine.allLanUrls || []).filter(u => u !== lan);
  const cached = await SyncEngine.loadBootstrapCache();
  document.getElementById("syncModalBody").innerHTML = `
    <div class="metric-box" style="border-color:rgba(56,189,248,0.45);">
      <div style="font-size:11px; color:var(--muted); margin-bottom:4px;">📱 iPhone Safari 局域网直连地址（同 Wi-Fi 或 Tailscale）：</div>
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <strong style="font-family:var(--mono); font-size:14px; color:var(--cyan); word-break:break-all;">${lan}</strong>
        <button type="button" class="btn btn-sm btn-primary" onclick="copyLanUrl('${lan}')">📋 复制</button>
      </div>
      ${altUrls.length ? `<div style="font-size:11px; font-family:var(--mono); color:var(--muted); margin-top:5px;">备选网卡地址：${altUrls.map(u => `<span style="cursor:pointer; color:#7dd3fc; text-decoration:underline; margin-right:8px;" onclick="copyLanUrl('${u}')">${u}</span>`).join("")}</div>` : ""}
      <div style="font-size:11px; color:var(--muted); margin-top:6px;">
        iPhone Safari 打开此网址 → 点底部「分享」→「添加到主屏幕」，即可作为全屏离线 PWA App 带进岩馆与力量房。
      </div>
    </div>

    <div class="metric-box">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <span>当前连接状态：</span>
        <strong style="color:${APP.online ? "var(--emerald)" : "var(--amber)"};">
          ${APP.online ? "🟢 已连接 PC 后端 (实时写盘)" : "🟡 离线缓存模式 (本地安全暂存)"}
        </strong>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; margin-top:6px;">
        <span>离线待同步队列 (Outbox)：</span>
        <strong style="font-family:var(--mono); color:${pend ? "#fde68a" : "#6ee7b7"};">${pend} 条待同步</strong>
      </div>
      <div style="font-size:11px; color:var(--muted); margin-top:6px;">
        离线包缓存时间：${cached?.saved_at ? cached.saved_at.replace("T", " ").slice(0, 19) : "尚未缓存"} · 动作库 ${APP.exercises.length} 项
      </div>
    </div>

    <div style="display:flex; justify-content:flex-end; gap:8px; flex-wrap:wrap;">
      <button type="button" class="btn" onclick="closeSyncModal()">关闭</button>
      <button type="button" class="btn btn-emerald" onclick="manualSyncNow()">🔄 立即检测连接并同步</button>
    </div>
  `;
  document.getElementById("syncModalBackdrop").classList.add("open");
}

function closeSyncModal() { document.getElementById("syncModalBackdrop").classList.remove("open"); }


/* =========================================================
   WEEKLY OFFLINE POCKET HTML EXPORT & RETURN IMPORT (v5.5)
   ========================================================= */
APP.pocketExportMode = "full"; // "full" (全功能离线OS含1346库) | "lite" (极简本周打卡包)
APP.pocketExportEmbedMedia = true;
APP.pocketExportEmbedGlb = false; // 可选内嵌 Z-Anatomy 医疗解剖 GLB
APP._parsedImportPayload = null;

function openPocketExportModal() {
  if (isStandalone()) return openStandaloneSyncModal();
  const meso = APP.mesocycle;
  if (!meso || !meso.weeks || !meso.weeks.length) return toast(t("请先生成激活周期", "Please generate & activate a mesocycle first"));
  const wi = APP.activeWeekIdx || 0;
  const wk = meso.weeks[wi];
  const baseLan = (SyncEngine.lanUrl || window.location.origin).replace(/\/+$/, "");
  const mode = APP.pocketExportMode || "full";
  const emb = APP.pocketExportEmbedMedia ? 1 : 0;
  const glb = APP.pocketExportEmbedGlb ? 1 : 0;
  const getUrl = mode === "full"
    ? `${baseLan}/api/html_pocket?mode=full&embed_media=${emb}&embed_glb=${glb}`
    : `${baseLan}/api/html_pocket?mode=lite&week=${wi}&embed_media=${emb}&embed_glb=${glb}`;

  const glbBadgeText = APP._mediaStatus
    ? (APP._mediaStatus.anatomy_atlas_glb?.exists
        ? t(`✓ 本地 ${(APP._mediaStatus.anatomy_atlas_glb.size_kb/1024).toFixed(2)} MB`, `✓ Local ${(APP._mediaStatus.anatomy_atlas_glb.size_kb/1024).toFixed(2)} MB`)
        : t("⚠️ 未检测到本地 GLB", "⚠️ Local GLB not found"))
    : "";

  document.getElementById("pocketExportTitle").textContent = mode === "full"
    ? t(`📦 导出「全功能单文件离线 OS」(.html · 内置 ${APP.exercises.length} 动作库)`, `📦 Export Full Offline OS (.html · ${APP.exercises.length} Exercises Built-in)`)
    : t(`📦 导出 W${wk.week_num}(${wk.ab}) 极简本周打卡包 (${wk.start_date})`, `📦 Export W${wk.week_num}(${wk.ab}) Lite Weekly Pack (${wk.start_date})`);

  document.getElementById("pocketExportBody").innerHTML = `
    <div class="metric-box">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div>
          <strong style="font-size:12.5px;">${t("① 离线 HTML 版本模式", "① Offline HTML Package Mode")}</strong>
          <div style="font-size:11px; color:var(--muted);">
            ${mode === "full"
              ? t("内置全部 6 大 Tab + 完整 1,346 动作库（纯 JSON 无损紧凑化），手机打开就能改排班、换动作、改PR、看恢复曲线与统计！", "Includes all 6 Tabs + full 1,346-exercise library: edit schedule, swap exercises, update PRs, view recovery curves & analytics offline!")
              : t("仅打包本周单周打卡表与本周动作，体积更小，适合极简打卡。", "Packs only the current week & core exercises for the smallest footprint.")}
          </div>
        </div>
        <div class="view-seg">
          <button type="button" class="${mode === "full" ? "active" : ""}" onclick="APP.pocketExportMode='full'; openPocketExportModal()">${t("🚀 全功能离线OS", "🚀 Full Offline OS")}</button>
          <button type="button" class="${mode === "lite" ? "active" : ""}" onclick="APP.pocketExportMode='lite'; openPocketExportModal()">${t("⚡ 极简本周包", "⚡ Lite Weekly")}</button>
        </div>
      </div>
    </div>

    <div class="metric-box">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div>
          <strong style="font-size:12.5px;">${t("② 内嵌当前周期动作实拍 GIF (Base64)", "② Embed Scheduled Exercise GIFs (Base64)")}</strong>
          <div style="font-size:11px; color:var(--muted);">${t("214 条核验 3D 动作零 GIF 体积；开启此项会把周期里用到的非 3D 扩展动作暗夜 GIF 打包进 HTML", "214 verified 3D exercises need 0 GIF bytes; embeds dark-mode GIFs for non-3D exercises used in your plan.")}</div>
        </div>
        <div class="view-seg">
          <button type="button" class="${APP.pocketExportEmbedMedia ? "active" : ""}" onclick="APP.pocketExportEmbedMedia=true; openPocketExportModal()">${t("🎬 含周期GIF", "🎬 With GIFs")}</button>
          <button type="button" class="${!APP.pocketExportEmbedMedia ? "active" : ""}" onclick="APP.pocketExportEmbedMedia=false; openPocketExportModal()">${t("⚡ 纯3D极速版", "⚡ 3D Only (Fast)")}</button>
        </div>
      </div>
    </div>

    <div class="metric-box" style="border-color:${APP.pocketExportEmbedGlb ? "rgba(168,85,247,0.55)" : "var(--border)"};">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div>
          <strong style="font-size:12.5px;">${t("③ 内嵌 Z-Anatomy 医疗解剖 3D 模型 (GLB)", "③ Embed Z-Anatomy Medical 3D Atlas (GLB)")} <span id="peGlbStatusTag" style="font-family:var(--mono);font-size:10.5px;color:var(--cyan);">${glbBadgeText}</span></strong>
          <div style="font-size:11px; color:var(--muted);">
            ${APP.pocketExportEmbedGlb
              ? t("已开启：将自动内联 GLTFLoader + media/anatomy_atlas.glb，离线也可切换「🧬 医疗解剖(GLB)」（文件会增加 GLB 对应体积）", "Enabled: inlines GLTFLoader + media/anatomy_atlas.glb so Medical Atlas 3D works offline (adds GLB file size).")
              : t("已关闭（默认轻量秒开）：离线使用内置「🧍 拟真人体 / 🗿 暗夜雕塑」360° 3D 肌肉人偶，整包仅约 2.5–5 MB", "Off (fast & lightweight): uses built-in procedural 360° 3D Mannequin (~2.5–5 MB total).")}
          </div>
        </div>
        <div class="view-seg">
          <button type="button" class="${!APP.pocketExportEmbedGlb ? "active" : ""}" onclick="APP.pocketExportEmbedGlb=false; openPocketExportModal()">${t("🗿 轻量程序化3D", "🗿 Procedural 3D")}</button>
          <button type="button" class="${APP.pocketExportEmbedGlb ? "active" : ""}" onclick="APP.pocketExportEmbedGlb=true; openPocketExportModal()">${t("🧬 内嵌医疗GLB", "🧬 Embed GLB")}</button>
        </div>
      </div>
    </div>

    <div class="metric-box" style="border-color:rgba(56,189,248,0.45);">
      <div style="font-size:11.5px; color:var(--cyan); font-weight:700; margin-bottom:5px;">${t("📱 方式 1：手机 HTML Pocket 直接 GET 拉取（零文件搬运）", "📱 Option 1: Direct GET Pull in HTML Pocket (No File Transfer)")}</div>
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <strong style="font-family:var(--mono); font-size:12px; color:#e0f2fe; word-break:break-all;">${getUrl}</strong>
        <button type="button" class="btn btn-sm btn-primary" onclick="copyLanUrl('${getUrl}')">${t("📋 复制URL", "📋 Copy URL")}</button>
      </div>
      <div style="font-size:11px; color:var(--muted); margin-top:6px;">
        • ${t("建议导入 iPhone 的 <strong>HTML Pocket</strong> App 离线长期运行（避免微信临时预览清空 localStorage）。", "Recommended: open in iPhone <strong>HTML Pocket</strong> App for persistent offline studioStorage.")}<br/>
        • ${t("手机上改完计划/PR/记录后，点顶部 <strong>「📤 导出修改回传电脑」</strong>，回电脑点「📥 导入同步包」即可勾选合并！", "After editing on phone, tap <strong>'📤 Export Sync (.json)'</strong> and use '📥 Import Sync Pack' on PC for selective merge.")}
      </div>
    </div>

    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
      <span style="font-size:11px; color:var(--muted);">${t("同时自动归档一份到电脑", "Also auto-archived to PC")} <code style="color:var(--cyan);">exports/</code></span>
      <div style="display:flex; gap:8px;">
        <button type="button" class="btn" onclick="closePocketExportModal()">${t("关闭", "Close")}</button>
        <button type="button" class="btn btn-emerald" onclick="downloadWeeklyPocketHtml(${wi})">${mode === "full" ? t("⬇️ 下载离线全功能OS .html", "⬇️ Download Full Offline OS .html") : t("⬇️ 下载极简本周包 .html", "⬇️ Download Lite Weekly .html")}</button>
      </div>
    </div>
  `;
  document.getElementById("pocketExportBackdrop").classList.add("open");
  if (!APP._mediaStatus && APP.online) {
    apiFetch("/api/media_status").then(st => {
      APP._mediaStatus = st;
      const tag = document.getElementById("peGlbStatusTag");
      if (tag) tag.textContent = st.anatomy_atlas_glb?.exists
        ? t(`✓ 本地 ${(st.anatomy_atlas_glb.size_kb/1024).toFixed(2)} MB`, `✓ Local ${(st.anatomy_atlas_glb.size_kb/1024).toFixed(2)} MB`)
        : t("⚠️ 未检测到本地 GLB", "⚠️ Local GLB not found");
    }).catch(() => {});
  }
}

function closePocketExportModal() { document.getElementById("pocketExportBackdrop").classList.remove("open"); }

async function downloadWeeklyPocketHtml(weekIdx) {
  if (!APP.online) return toast(t("⚠️ 需要启动电脑后端 start_lan.bat 才能打包本地 media/ 与数据库", "⚠️ Start PC backend server.py first to pack local media/ & database"));
  await persistMesocycle();
  const mode = APP.pocketExportMode || "full";
  const emb = APP.pocketExportEmbedMedia ? 1 : 0;
  const glb = APP.pocketExportEmbedGlb ? 1 : 0;
  const url = `/api/html_pocket?mode=${mode}&week=${weekIdx}&embed_media=${emb}&embed_glb=${glb}&download=1`;
  const a = document.createElement("a");
  a.href = url;
  a.click();
  toast(mode === "full"
    ? t(`📦 正在打包全功能离线 OS（内置 ${APP.exercises.length} 动作库${glb ? " + 医疗GLB" : ""}）...`, `📦 Building Full Offline OS (${APP.exercises.length} exercises${glb ? " + Medical GLB" : ""})...`)
    : t("📦 正在打包并下载极简本周离线 HTML...", "📦 Building Lite Weekly Offline HTML..."));
}

function openPocketImportModal() {
  APP._parsedImportPayload = null;
  const ta = document.getElementById("pocketImportText");
  if (ta) {
    ta.value = "";
    ta.placeholder = t('在此粘贴 {"schema":"apex_full_sync_v2", ...}', 'Paste {"schema":"apex_full_sync_v2", ...} here');
  }
  document.getElementById("pocketImportPreview").innerHTML = t("等待选择 .json 文件或粘贴手机回传文本...", "Waiting for .json file or pasted sync payload...");
  const cbBox = document.getElementById("pocketImportCheckboxes");
  if (cbBox) { cbBox.style.display = "none"; cbBox.innerHTML = ""; }
  const bd = document.getElementById("pocketImportBackdrop");
  bd.classList.add("open");
  if (isEn()) DOM_I18N.applyToTree(bd);
}
function closePocketImportModal() { document.getElementById("pocketImportBackdrop").classList.remove("open"); }

function loadPocketReturnFile(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    document.getElementById("pocketImportText").value = String(reader.result || "");
    previewPocketImportText();
  };
  reader.readAsText(file, "utf-8");
}

function previewPocketImportText() {
  const txt = (document.getElementById("pocketImportText").value || "").trim();
  const box = document.getElementById("pocketImportPreview");
  const cbBox = document.getElementById("pocketImportCheckboxes");
  APP._parsedImportPayload = null;
  if (!txt) {
    box.innerHTML = t("等待选择 .json 文件或粘贴手机回传文本...", "Waiting for .json file or pasted sync payload...");
    if (cbBox) { cbBox.style.display = "none"; cbBox.innerHTML = ""; }
    return;
  }
  try {
    const obj = JSON.parse(txt);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw Error();
    if (obj.mesocycle && (!Array.isArray(obj.mesocycle.weeks) || obj.mesocycle.weeks.length>104 ||
      !obj.mesocycle.weeks.every(w=>Array.isArray(w?.days) && w.days.length===7 && w.days.every(d=>Array.isArray(d?.items) && d.items.every(it=>typeof it?.ex_id==="string"))))) throw Error();
    if (obj.logs && (!Array.isArray(obj.logs) || obj.logs.some(l=>!l || typeof l!=="object"))) throw Error();
    APP._parsedImportPayload = obj;
    const hasMeso = !!(obj.mesocycle && Array.isArray(obj.mesocycle.weeks) && obj.mesocycle.weeks.length);
    const hasProf = !!(obj.profile && typeof obj.profile === "object" && Object.keys(obj.profile).length);
    const logs = Array.isArray(obj.logs) ? obj.logs : [];
    const hasSs = !!(obj.session_state && typeof obj.session_state === "object");
    const setsCnt = Object.keys(obj.session_state?.telemetry || {}).length;
    const customEx = Array.isArray(obj.custom_exercises) ? obj.custom_exercises : [];
    const totTon = logs.reduce((s, l) => s + (Number(l.tonnage_kg) || 0), 0);
    const totSrpe = logs.reduce((s, l) => s + (Number(l.srpe_load) || 0), 0);

    box.innerHTML = `<span style="color:var(--emerald); font-weight:700;">${t("✅ 同步包校验通过", "✅ Sync Package Verified")}</span> (${t("格式：", "Schema: ")}<code>${obj.schema || "apex_pocket_return_v1"}</code> · ${t("导出时间：", "Exported: ")}${obj.exported_at || "—"})<br/><span style="font-size:11px; color:var(--muted);">${t("请在下方勾选本次要合并的项目（未勾选项目将保持原样不变）：", "Select the sections to merge below (unchecked items stay unchanged):")}</span>`;

    if (cbBox) {
      const rows = [];
      if (hasMeso) {
        const m = obj.mesocycle;
        const mName = isEn() ? DOM_I18N.toEn(m.name || "Untitled Cycle") : (m.name || "未命名周期");
        const mSub = t(
          `${mName} · 共 ${m.weeks.length} 周 (${m.start_date || "?"} ~ ${m.effective_end_date || m.end_date || "?"}) · 将替换当前激活周期`,
          `${mName} · ${m.weeks.length} wks (${m.start_date || "?"} ~ ${m.effective_end_date || m.end_date || "?"}) · Replaces active cycle`
        );
        rows.push(`
          <label class="metric-box" style="display:flex; align-items:flex-start; gap:10px; cursor:pointer; border-color:rgba(56,189,248,0.45);">
            <input type="checkbox" id="impChkMeso" checked style="margin-top:3px; width:16px; height:16px; accent-color:var(--cyan);" />
            <div>
              <strong style="color:var(--cyan);">${t("📅 周期与排班计划 (mesocycle)", "📅 Mesocycle Plan & Schedule (mesocycle)")}</strong>
              <div style="font-size:11px; color:var(--muted); margin-top:2px;">${mSub}</div>
            </div>
          </label>
        `);
      }
      if (hasProf) {
        const pr = obj.profile;
        const prSub = t(
          `体重 ${pr.bw}kg · 深蹲 ${pr.squat_1rm} · 硬拉 ${pr.deadlift_1rm} · 卧推 ${pr.bench_1rm} · OHP ${pr.ohp_1rm} · 攀岩 ${pr.climb_grade || "f6c"}`,
          `BW ${pr.bw}kg · Squat ${pr.squat_1rm} · DL ${pr.deadlift_1rm} · Bench ${pr.bench_1rm} · OHP ${pr.ohp_1rm} · Climb ${pr.climb_grade || "f6c"}`
        );
        rows.push(`
          <label class="metric-box" style="display:flex; align-items:flex-start; gap:10px; cursor:pointer; border-color:rgba(245,158,11,0.45);">
            <input type="checkbox" id="impChkProfile" checked style="margin-top:3px; width:16px; height:16px; accent-color:var(--amber);" />
            <div>
              <strong style="color:#fde68a;">${t("⚡ 运动员 PR 与攀岩等级 (profile)", "⚡ Athlete PRs & Climbing Grade (profile)")}</strong>
              <div style="font-size:11px; color:var(--muted); margin-top:2px;">${prSub}</div>
            </div>
          </label>
        `);
      }
      if (logs.length || hasSs) {
        rows.push(`
          <label class="metric-box" style="display:flex; align-items:flex-start; gap:10px; cursor:pointer; border-color:rgba(16,185,129,0.45);">
            <input type="checkbox" id="impChkLogs" checked style="margin-top:3px; width:16px; height:16px; accent-color:var(--emerald);" />
            <div>
              <strong style="color:var(--emerald);">${t("📒 训练日志与逐组实测 (logs + session_state)", "📒 Training Logs & Per-Set Telemetry (logs + session_state)")}</strong>
              <div style="font-size:11px; color:var(--muted); margin-top:2px;">${t(
                `包含 <strong>${logs.length} 天</strong> 训练日志 · <strong>${setsCnt} 项</strong> 逐组实测 · 总吨位 ${totTon.toLocaleString()} kg · ${totSrpe} sRPE（增量去重合并）`,
                `<strong>${logs.length} days</strong> of logs · <strong>${setsCnt}</strong> per-set records · ${totTon.toLocaleString()} kg tonnage · ${totSrpe} sRPE (deduplicated merge)`
              )}</div>
            </div>
          </label>
        `);
      }
      if (customEx.length || obj.deleted_ex_ids?.length) {
        const names = customEx.slice(0, 3).map(e => exName(e) || e.name || e.id).join(", ");
        rows.push(`
          <label class="metric-box" style="display:flex; align-items:flex-start; gap:10px; cursor:pointer; border-color:rgba(168,85,247,0.45);">
            <input type="checkbox" id="impChkCustomEx" checked style="margin-top:3px; width:16px; height:16px; accent-color:var(--violet);" />
            <div>
              <strong style="color:#d8b4fe;">${t(`📚 动作变更（含移除） (${customEx.length} 条)`, `📚 Exercise changes, including removals (${customEx.length})`)}</strong>
              <div style="font-size:11px; color:var(--muted); margin-top:2px;">${names}${customEx.length > 3 ? t(" 等", " ...") : ""}</div>
            </div>
          </label>
        `);
      }
      if (!rows.length) {
        cbBox.style.display = "none";
        cbBox.innerHTML = "";
      } else {
        cbBox.style.display = "flex";
        cbBox.innerHTML = rows.join("");
      }
    }
  } catch (e) {
    box.innerHTML = `<span style="color:#fca5a5;">${t("❌ JSON 格式不完整，请确认已完整复制全部回传内容。", "❌ Incomplete JSON. Please paste the full sync payload.")}</span>`;
    if (cbBox) { cbBox.style.display = "none"; cbBox.innerHTML = ""; }
  }
}

async function submitPocketImport() {
  const txt = (document.getElementById("pocketImportText").value || "").trim();
  if (!txt) return toast(t("请先选择回传文件或粘贴回传文本", "Please select a .json file or paste sync JSON first"));
  let parsed = APP._parsedImportPayload;
  if (!parsed) {
    return toast(t("请检查同步包或重新预览。", "Check your sync package and preview it again."));
  }

  const chkMeso = document.getElementById("impChkMeso");
  const chkProf = document.getElementById("impChkProfile");
  const chkLogs = document.getElementById("impChkLogs");
  const chkCex  = document.getElementById("impChkCustomEx");

  const merge_options = {
    mesocycle: chkMeso ? chkMeso.checked : false,
    profile: chkProf ? chkProf.checked : false,
    logs: chkLogs ? chkLogs.checked : false,
    session_state: chkLogs ? chkLogs.checked : false,
    custom_exercises: chkCex ? chkCex.checked : false
  };

  if (!Object.values(merge_options).some(Boolean)) {
    return toast(t("⚠️ 请至少勾选一项需要合并的数据！", "⚠️ Please select at least one section to merge!"));
  }

  if (isStandalone() || !APP.online) {
    const appliedLabels = [];
    if (merge_options.mesocycle && parsed.mesocycle?.weeks?.length) {
      APP.mesocycle = parsed.mesocycle;
      APP.mesocycle.blueprint = normalizeBlueprint(APP.mesocycle.blueprint);
      APP.draftMeso = JSON.parse(JSON.stringify(APP.mesocycle));
      await persistMesocycle();
      appliedLabels.push(t("📅周期计划", "📅Plan"));
    }
    if (merge_options.profile && parsed.profile && typeof parsed.profile === "object") {
      APP.profile = { ...APP.profile, ...parsed.profile };
      await saveProfile(true);
      appliedLabels.push(t("⚡PR基准", "⚡PRs"));
    }
    if (merge_options.logs && Array.isArray(parsed.logs)) {
      const seen = new Set(APP.logs.map(l => l.log_id));
      parsed.logs.forEach(l => { if (l && l.log_id && !seen.has(l.log_id)) { APP.logs.unshift(l); seen.add(l.log_id); } });
      if (isStandalone()) StandaloneStore.write("logs", APP.logs);
      appliedLabels.push(t(`📒日志(${parsed.logs.length})`, `📒Logs(${parsed.logs.length})`));
    }
    if (merge_options.session_state && parsed.session_state) {
      APP.checked = { ...APP.checked, ...(parsed.session_state.checked || {}) };
      APP.telemetry = { ...APP.telemetry, ...(parsed.session_state.telemetry || {}) };
      if (parsed.session_state.auto) { APP.auto = { ...APP.auto, ...parsed.session_state.auto }; syncAutoregControlsUI(); }
      saveLocalState();
    }
    if (merge_options.custom_exercises) {
      (Array.isArray(parsed.custom_exercises) ? parsed.custom_exercises : []).forEach(cex => {
        if (!cex || !cex.id) return;
        const idx = APP.exercises.findIndex(e => e.id === cex.id);
        if (idx >= 0) APP.exercises[idx] = cex; else APP.exercises.unshift(cex);
        if (isStandalone()) StandaloneStore.recordCustomExercise(cex);
      });
      for (const id of Array.isArray(parsed.deleted_ex_ids) ? parsed.deleted_ex_ids : []) {
        if (typeof id !== 'string') continue;
        APP.exercises = APP.exercises.filter(e => e.id !== id);
        StandaloneStore.recordDeletedExercise(id);
      }
      rebuildExMap();
      appliedLabels.push(t(`📚动作(${(parsed.custom_exercises || []).length})`, `📚Exercises(${(parsed.custom_exercises || []).length})`));
    }
    closePocketImportModal();
    renderAll();
    toast(t(`🎉 离线合并完成：${appliedLabels.join(" + ")}`, `🎉 Offline merge complete: ${appliedLabels.join(" + ")}`));
    return;
  }

  try {
    const res = await apiFetch("/api/import_pocket_result", {
      method: "POST",
      body: JSON.stringify({ payload: parsed, merge_options })
    });
    APP.online = true;
    const appliedLabels = [];
    if (res.applied?.mesocycle && res.mesocycle?.weeks?.length) {
      APP.mesocycle = res.mesocycle;
      APP.mesocycle.blueprint = normalizeBlueprint(APP.mesocycle.blueprint);
      APP.draftMeso = JSON.parse(JSON.stringify(APP.mesocycle));
      studioStorage.setItem("apex_mesocycle_v4", JSON.stringify(APP.mesocycle));
      appliedLabels.push(t("📅周期计划", "📅Plan"));
    }
    if (res.applied?.profile && res.profile?.bw) {
      APP.profile = res.profile;
      appliedLabels.push(t("⚡PR基准", "⚡PRs"));
    }
    if (res.applied?.logs && Array.isArray(res.logs)) {
      APP.logs = res.logs;
      appliedLabels.push(t(`📒日志(${res.logs_imported || 0})`, `📒Logs(${res.logs_imported || 0})`));
    }
    if (res.applied?.session_state && res.session_state) {
      APP.checked = { ...APP.checked, ...(res.session_state.checked || {}) };
      APP.telemetry = { ...APP.telemetry, ...(res.session_state.telemetry || {}) };
      if (res.session_state.auto) { APP.auto = { ...APP.auto, ...res.session_state.auto }; syncAutoregControlsUI(); }
      studioStorage.setItem("apex_checked_v4", JSON.stringify(APP.checked));
      studioStorage.setItem("apex_telem_v4", JSON.stringify(APP.telemetry));
    }
    if (res.applied?.custom_exercises && Array.isArray(res.exercises)) {
      APP.exercises = res.exercises;
      rebuildExMap();
      appliedLabels.push(t(`📚动作(${res.custom_exercises_merged || 0})`, `📚Exercises(${res.custom_exercises_merged || 0})`));
    }
    closePocketImportModal();
    renderAll();
    toast(t(`🎉 合并成功！已更新：${appliedLabels.join(" + ") || "完成"}`, `🎉 Merged successfully: ${appliedLabels.join(" + ") || "Done"}`));
  } catch (err) {
    toast(t("❌ 导入失败：", "❌ Import failed: ") + err.message);
  }
}

function copyLanUrl(url) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(() => toast("✅ 已复制局域网地址: " + url)).catch(() => toast(url));
  } else {
    toast(url);
  }
}

async function manualSyncNow() {
  const ok = await SyncEngine.flushOutbox(false);
  if (ok) {
    try {
      const data = await apiFetch("/api/bootstrap");
      APP.online = true;
      APP.profile = data.profile || APP.profile;
      APP.exercises = data.exercises || APP.exercises;
      APP.logs = data.logs || APP.logs;
      if (data.mesocycle && data.mesocycle.weeks) { APP.mesocycle = data.mesocycle; APP.mesocycle.blueprint = normalizeBlueprint(APP.mesocycle.blueprint); }
      if (data.session_state) {
        APP.checked = data.session_state.checked || {};
        APP.telemetry = data.session_state.telemetry || {};
        if (data.session_state.auto) { APP.auto = { ...APP.auto, ...data.session_state.auto }; syncAutoregControlsUI(); }
        studioStorage.setItem("apex_checked_v4", JSON.stringify(APP.checked));
        studioStorage.setItem("apex_telem_v4", JSON.stringify(APP.telemetry));
      }
      if (data.meta?.lan_url) SyncEngine.lanUrl = data.meta.lan_url;
      SyncEngine.saveBootstrapCache(data);
      rebuildExMap();
      renderAll();
      toast("✅ 已与电脑端完成双向最新数据同步！");
    } catch {
      toast("⚠️ 暂未连上电脑端，继续使用本地离线缓存");
    }
  }
  SyncEngine.updateStatusBadge();
  openSyncModal();
}

// Unified View Mode (PC & iPhone show identical full UI by default; Pocket Focus is strictly opt-in!)
APP.pocketMode = (studioStorage.getItem("apex_pocket_mode") ?? (window.innerWidth <= 768 ? "1" : "0")) === "1";
APP.pocketDayIdx = (new Date().getDay() + 6) % 7; // Mon=0 .. Sun=6
APP.dayFilter = "all"; // "all" or 0..6 — unified day filter on both PC & iPhone
APP.expandedInlineSets = {}; // key -> boolean (expand inline per-set table right in card)

function applyPocketModeClass() {
  document.body.classList.toggle("pocket-mode", !!APP.pocketMode);
  const btn = document.getElementById("pocketToggleBtn");
  if (btn) {
    btn.textContent = APP.pocketMode ? "🖥️ 完整桌面" : "📱 随身模式";
    btn.className = "btn btn-sm" + (APP.pocketMode ? " btn-primary" : "");
  }
}

function togglePocketMode() {
  APP.pocketMode = !APP.pocketMode;
  studioStorage.setItem("apex_pocket_mode", APP.pocketMode ? "1" : "0");
  applyPocketModeClass();
  renderSchedule();
  toast(APP.pocketMode ? "📱 已切换至随身训练极简模式（单日聚焦 + 快捷推组）" : "🖥️ 已切换至完整桌面 7 天全览模式");
}

function selectPocketDay(dIdx) {
  APP.pocketDayIdx = Math.max(0, Math.min(6, dIdx));
  renderSchedule();
}

function renderPocketBar(wk) {
  const bar = document.getElementById("pocketGymBar");
  if (!bar) return;
  const todayIdx = (new Date().getDay() + 6) % 7;
  const state = getReadinessState();
  const stateMeta = {
    green:  { label: "🟢 绿灯满血", cls: "active-green" },
    yellow: { label: "🟡 黄灯减组", cls: "active-amber" },
    red:    { label: "🔴 红灯熔断", cls: "active-red" }
  }[state];

  const dayPills = WEEKDAY_NAMES.map((dn, idx) => {
    const active = idx === APP.pocketDayIdx ? "active" : "";
    const todayCls = idx === todayIdx ? "today-dot" : "";
    return `<button type="button" class="pocket-day-pill ${active} ${todayCls}" onclick="selectPocketDay(${idx})">${dn}</button>`;
  }).join("");

  bar.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
      <strong style="font-size:12.5px; color:var(--cyan);">📱 随身训练模式 · W${wk.week_num}(${wk.ab})</strong>
      <div style="display:flex; gap:5px; align-items:center;">
        <button type="button" class="pill ${stateMeta.cls}" style="padding:3px 9px; font-size:11px;" onclick="cyclePocketReadiness()">${stateMeta.label} ↻</button>
        <button type="button" class="pill ${APP.auto.pulley >= 3 ? "active-red" : ""}" style="padding:3px 9px; font-size:11px;" onclick="togglePocketPulley()">🤏 滑轮:${APP.auto.pulley}</button>
      </div>
    </div>
    <div class="pocket-day-pills">${dayPills}</div>
  `;
}

function cyclePocketReadiness() {
  const order = ["green", "yellow", "red"];
  const next = order[(order.indexOf(APP.auto.hrv) + 1) % order.length];
  APP.auto.hrv = next;
  const map = { green: ["绿灯", "var(--emerald)"], yellow: ["黄灯", "var(--amber)"], red: ["红灯", "var(--crimson)"] };
  const lbl = document.getElementById("lblHrv");
  if (lbl) { lbl.textContent = map[next][0]; lbl.style.color = map[next][1]; }
  renderSchedule();
}

function togglePocketPulley() {
  APP.auto.pulley = APP.auto.pulley >= 3 ? 0 : 3;
  const lbl = document.getElementById("lblPulley");
  if (lbl) lbl.textContent = `${APP.auto.pulley} / 10`;
  renderSchedule();
  toast(APP.auto.pulley >= 3 ? "🔴 滑轮晨僵设为 3/10：已锁定高握力项，点「一键退阶」切换 40% 修复" : "🟢 滑轮晨僵已重置为 0/10");
}

/* =========================================================
   TRUE PER-SET LOGGING & REAL-TIME AUTO-CALCULATION ENGINE (v5.4)
   Zero lazy averages: every set has independent weight, reps, MV, VL%, RPE, done!
   ========================================================= */
const SetEngine = {
  parseDefaultReps(repsStr) {
    const m = String(repsStr || "").match(/(\d+)/);
    return m ? Math.max(1, Number(m[1])) : 5;
  },

  makeDefaultSet(ex, item, done = false) {
    return {
      done: !!done,
      weight: calcNumericWeight(ex, item.load_delta || 0),
      reps: this.parseDefaultReps(item.reps),
      mv: null,
      vloss: null,
      rpe: Number(item.rpe || 8.0)
    };
  },

  // Normalize legacy scalar telemetry OR empty telemetry into clean sets_data[]
  ensureRecord(ex, item, prev, adjSets = null) {
    const targetSets = Math.max(1, Number(adjSets || item.sets || 3));
    if (prev && Array.isArray(prev.sets_data) && prev.sets_data.length) {
      return {
        sets_data: prev.sets_data.map(s => ({
          done: !!s.done,
          weight: Number(s.weight) || 0,
          reps: Math.max(0, Number(s.reps) || 0),
          mv: (s.mv !== null && s.mv !== "" && !isNaN(Number(s.mv)) && Number(s.mv) > 0) ? Number(s.mv) : null,
          vloss: (s.vloss !== null && s.vloss !== "" && !isNaN(Number(s.vloss))) ? Number(s.vloss) : null,
          rpe: (s.rpe !== null && s.rpe !== "" && !isNaN(Number(s.rpe)) && Number(s.rpe) > 0) ? Number(s.rpe) : null
        })),
        cardio_min: Number(prev.cardio_min) || 0,
        climb_note: prev.climb_note || ""
      };
    }
    // Upgrade legacy v5.3 scalar record seamlessly into per-set rows
    const cnt = prev && Number(prev.sets) > 0 ? Number(prev.sets) : targetSets;
    const baseW = prev && prev.weight !== undefined ? Number(prev.weight) : calcNumericWeight(ex, item.load_delta || 0);
    const baseR = prev && Number(prev.reps) > 0 ? Number(prev.reps) : this.parseDefaultReps(item.reps);
    const baseMv = prev && prev.mv ? Number(prev.mv) : null;
    const baseVl = prev && prev.vloss ? Number(prev.vloss) : null;
    const baseRpe = prev && prev.rpe ? Number(prev.rpe) : Number(item.rpe || 8.0);
    const hasLegacy = !!(prev && (prev.weight !== undefined || prev.reps !== undefined || prev.mv !== undefined));
    const sets_data = [];
    for (let i = 0; i < cnt; i++) {
      sets_data.push({ done: hasLegacy, weight: baseW, reps: baseR, mv: baseMv, vloss: baseVl, rpe: baseRpe });
    }
    const repNum = this.parseDefaultReps(item.reps);
    return {
      sets_data,
      cardio_min: prev?.cardio_min ?? ((ex.domains || []).includes("cardio") ? repNum : 0),
      climb_note: prev?.climb_note ?? ""
    };
  },

  // Real-time automatic computation from exact per-set rows!
  computeMetrics(ex, item, rec) {
    const allSets = (rec && Array.isArray(rec.sets_data)) ? rec.sets_data : [];
    const doneSets = allSets.filter(s => s.done);
    // Compute over completed sets if any are checked; otherwise preview over all planned/edited rows
    const active = doneSets.length ? doneSets : allSets;

    let tonnage = 0, totalReps = 0, weightedSum = 0;
    let topWeight = 0, topReps = 0, bestE1rm = 0;
    const mvs = [], vls = [], rpes = [];
    let rtsC = 0, rtsP = 0;

    const f = ex.load_formula || {};
    const prBase = f.type === "pr" ? Number(APP.profile[f.base] || 0) : 0;

    active.forEach(s => {
      const w = Math.max(0, Number(s.weight) || 0);
      const r = Math.max(0, Number(s.reps) || 0);
      tonnage += w * r;
      totalReps += r;
      weightedSum += w * r;

      if (w > topWeight || (w === topWeight && r > topReps)) {
        topWeight = w; topReps = r;
      }
      if (w > 0 && r > 0) {
        const e1 = r === 1 ? w : Math.round(w * (1 + r / 30));
        if (e1 > bestE1rm) bestE1rm = e1;
      }
      if (s.mv && s.mv > 0) mvs.push(Number(s.mv));
      if (s.vloss !== null && s.vloss !== undefined && s.vloss !== "") vls.push(Number(s.vloss));
      if (s.rpe && s.rpe > 0) rpes.push(Number(s.rpe));

      // Exact per-set RTS stress!
      const pct1rm = (prBase > 0 && w > 0) ? (w / prBase) : (f.type === "pr" ? (f.pct || 0.80) + (item.load_delta || 0) : 0.70);
      const setRts = computeRtsStress(ex, 1, r || 5, pct1rm, s.rpe || item.rpe || 7.8, s.vloss ?? item.vl ?? 14);
      rtsC += setRts.central;
      rtsP += setRts.peripheral;
    });

    const n = active.length || 1;
    const avgWeight = totalReps > 0 ? Math.round((weightedSum / totalReps) * 10) / 10 : (active.length ? Math.round((active.reduce((a, s) => a + (Number(s.weight) || 0), 0) / n) * 10) / 10 : 0);
    const avgReps = Math.round((totalReps / n) * 10) / 10;
    const avgMv = mvs.length ? Math.round((mvs.reduce((a, b) => a + b, 0) / mvs.length) * 100) / 100 : null;
    const peakMv = mvs.length ? Math.round(Math.max(...mvs) * 100) / 100 : null;
    const maxVloss = vls.length ? Math.max(...vls) : null;
    const avgRpe = rpes.length ? Math.round((rpes.reduce((a, b) => a + b, 0) / rpes.length) * 10) / 10 : null;
    const maxRpe = rpes.length ? Math.max(...rpes) : null;

    return {
      total_sets: allSets.length,
      done_sets: doneSets.length,
      active_sets: active.length,
      total_reps: totalReps,
      tonnage_kg: Math.round(tonnage),
      avg_weight: avgWeight,
      avg_reps: avgReps,
      top_weight: topWeight,
      top_reps: topReps,
      top_set_str: topWeight > 0 ? `${topWeight}kg×${topReps}` : (topReps > 0 ? `${topReps}次` : "—"),
      best_e1rm: bestE1rm,
      avg_mv: avgMv,
      peak_mv: peakMv,
      max_vloss: maxVloss,
      avg_rpe: avgRpe,
      max_rpe: maxRpe,
      rts_central: Math.round(rtsC * 100) / 100,
      rts_peripheral: Math.round(rtsP * 100) / 100
    };
  },

  // Persist normalized record + auto-computed fields onto APP.telemetry[key]
  commitRecord(key, ex, item, rec) {
    const m = this.computeMetrics(ex, item, rec);
    APP.telemetry[key] = {
      sets_data: rec.sets_data,
      cardio_min: Number(rec.cardio_min) || 0,
      climb_note: (rec.climb_note || "").trim(),
      // Auto-computed scalar mirrors (always derived from sets_data, never hand-typed!)
      sets: m.done_sets || m.total_sets,
      weight: m.top_weight || m.avg_weight,
      reps: m.avg_reps,
      tonnage_kg: m.tonnage_kg,
      best_e1rm: m.best_e1rm,
      mv: m.avg_mv,
      peak_mv: m.peak_mv,
      vloss: m.max_vloss,
      rpe: m.avg_rpe,
      computed: m
    };
    APP.checked[key] = m.done_sets > 0;
    saveLocalState();
    return APP.telemetry[key];
  }
};

function selectDayFilter(val) {
  APP.dayFilter = val;
  if (val !== "all") APP.pocketDayIdx = Number(val);
  renderSchedule();
}

function toggleInlineSets(dIdx, iIdx) {
  const meso = APP.mesocycle, wk = meso.weeks[APP.activeWeekIdx];
  const item = wk.days[dIdx].items[iIdx], ex = APP.exMap[item.ex_id];
  if (!ex) return;
  const key = `${meso.meso_id}_w${APP.activeWeekIdx}_d${dIdx}_i${iIdx}`;
  const open = !APP.expandedInlineSets[key];
  APP.expandedInlineSets[key] = open;
  if (open && !APP.telemetry[key]?.sets_data) {
    const rec = SetEngine.ensureRecord(ex, item, APP.telemetry[key]);
    SetEngine.commitRecord(key, ex, item, rec);
  }
  renderSchedule();
}

function updateInlineSetField(dIdx, iIdx, sIdx, field, rawVal) {
  const meso = APP.mesocycle, wk = meso.weeks[APP.activeWeekIdx];
  const item = wk.days[dIdx].items[iIdx], ex = APP.exMap[item.ex_id];
  if (!ex) return;
  const key = `${meso.meso_id}_w${APP.activeWeekIdx}_d${dIdx}_i${iIdx}`;
  const rec = SetEngine.ensureRecord(ex, item, APP.telemetry[key]);
  const row = rec.sets_data[sIdx];
  if (!row) return;
  if (field === "done") {
    row.done = !!rawVal;
    if (row.done) beep(740, 0.12, true);
  }
  else if (field === "weight") row.weight = Math.max(0, parseFloat(rawVal) || 0);
  else if (field === "reps") row.reps = Math.max(0, parseInt(rawVal, 10) || 0);
  else if (field === "mv") { const v = parseFloat(rawVal); row.mv = (!isNaN(v) && v > 0) ? v : null; }
  else if (field === "vloss") { const v = parseFloat(rawVal); row.vloss = (!isNaN(v) && v >= 0) ? v : null; }
  else if (field === "rpe") { const v = parseFloat(rawVal); row.rpe = (!isNaN(v) && v > 0) ? Math.min(10, Math.max(1, v)) : null; }
  SetEngine.commitRecord(key, ex, item, rec);
  renderSchedule();
}

function addInlineSetRow(dIdx, iIdx) {
  const meso = APP.mesocycle, wk = meso.weeks[APP.activeWeekIdx];
  const item = wk.days[dIdx].items[iIdx], ex = APP.exMap[item.ex_id];
  if (!ex) return;
  const key = `${meso.meso_id}_w${APP.activeWeekIdx}_d${dIdx}_i${iIdx}`;
  const rec = SetEngine.ensureRecord(ex, item, APP.telemetry[key]);
  const last = rec.sets_data[rec.sets_data.length - 1] || SetEngine.makeDefaultSet(ex, item, false);
  rec.sets_data.push({ ...last, done: false, mv: null, vloss: null });
  SetEngine.commitRecord(key, ex, item, rec);
  renderSchedule();
}

function removeInlineSetRow(dIdx, iIdx, sIdx) {
  const meso = APP.mesocycle, wk = meso.weeks[APP.activeWeekIdx];
  const item = wk.days[dIdx].items[iIdx], ex = APP.exMap[item.ex_id];
  if (!ex) return;
  const key = `${meso.meso_id}_w${APP.activeWeekIdx}_d${dIdx}_i${iIdx}`;
  const rec = SetEngine.ensureRecord(ex, item, APP.telemetry[key]);
  if (rec.sets_data.length <= 1) return toast("至少保留 1 组");
  rec.sets_data.splice(sIdx, 1);
  SetEngine.commitRecord(key, ex, item, rec);
  renderSchedule();
}

function markAllInlineSetsDone(dIdx, iIdx) {
  const meso = APP.mesocycle, wk = meso.weeks[APP.activeWeekIdx];
  const item = wk.days[dIdx].items[iIdx], ex = APP.exMap[item.ex_id];
  if (!ex) return;
  const key = `${meso.meso_id}_w${APP.activeWeekIdx}_d${dIdx}_i${iIdx}`;
  const rec = SetEngine.ensureRecord(ex, item, APP.telemetry[key]);
  const allDone = rec.sets_data.every(s => s.done);
  rec.sets_data.forEach(s => { s.done = !allDone; });
  if (!allDone) beep(880, 0.16, true);
  SetEngine.commitRecord(key, ex, item, rec);
  renderSchedule();
}

function skipTimerPhase() {
  if (TM.phase === "work" && TM.rest > 0) {
    TM.phase = "rest"; TM.rem = TM.rest; beep(660, 0.15);
  } else if (TM.round < TM.totalRounds) {
    TM.round++; TM.phase = "work"; TM.rem = TM.work; beep(880, 0.18);
  } else {
    pauseTimer(); TM.rem = 0;
  }
  updateTimerUI();
}

function closeDockTimer() {
  pauseTimer();
  const dock = document.getElementById("dockTimerBar");
  if (dock) dock.classList.remove("open");
}

function syncAutoregControlsUI() {
  const hrvMap = { green: ["绿灯", "var(--emerald)"], yellow: ["黄灯", "var(--amber)"], red: ["红灯", "var(--crimson)"] };
  const vbtMap = { normal: ["正常", "var(--emerald)"], mild: ["掉>0.06m/s", "var(--amber)"], severe: ["掉>20%", "var(--crimson)"] };
  const lh = document.getElementById("lblHrv");
  if (lh && hrvMap[APP.auto.hrv]) { lh.textContent = hrvMap[APP.auto.hrv][0]; lh.style.color = hrvMap[APP.auto.hrv][1]; }
  const lv = document.getElementById("lblVbt");
  if (lv && vbtMap[APP.auto.vbt]) { lv.textContent = vbtMap[APP.auto.vbt][0]; lv.style.color = vbtMap[APP.auto.vbt][1]; }
  const lp = document.getElementById("lblPulley");
  if (lp) lp.textContent = `${APP.auto.pulley || 0} / 10`;
  const lk = document.getElementById("lblPatellar");
  if (lk) lk.textContent = `${APP.auto.patellar || 0} / 10`;
}

async function bootstrap() {
  applyPocketModeClass();
  loadLocalState();
  let serverHadMeso = false;
  let serverSessionState = null;

  if (isStandalone()) {
    const sa = window.__APEX_STANDALONE__;
    APP.online = false;
    if (sa.lan_url) SyncEngine.lanUrl = sa.lan_url;

    // If user opened a NEWER exported HTML (different export_id), cleanly refresh standalone edits from PC snapshot
    const prevExpId = StandaloneStore.read("exportId", null);
    if (sa.export_id && prevExpId !== sa.export_id) {
      StandaloneStore.clearAllEdits();
      StandaloneStore.write("exportId", sa.export_id);
    }

    // 1. Decode embedded full 1,346-exercise library (gzip + base64)
    try {
      APP.exercises = await StandaloneStore.decodeExercises(sa);
    } catch (e) {
      console.error("[Standalone] Exercise decode failed:", e);
      toast("⚠️ " + e.message);
      APP.exercises = [];
    }
    // Overlay mobile custom/edited/deleted exercises
    const customEx = StandaloneStore.read("customEx", []);
    const delSet = new Set(StandaloneStore.read("deletedEx", []));
    if (delSet.size) APP.exercises = APP.exercises.filter(e => !delSet.has(e.id));
    customEx.forEach(cex => {
      const idx = APP.exercises.findIndex(e => e.id === cex.id);
      if (idx >= 0) APP.exercises[idx] = cex; else APP.exercises.unshift(cex);
    });

    // 2. Load Profile, Mesocycle, Logs, Session State (localStorage overrides embedded snapshot)
    APP.profile = StandaloneStore.read("profile", null) || JSON.parse(JSON.stringify(sa.profile || {}));
    APP.mesocycle = StandaloneStore.read("mesocycle", null) || JSON.parse(JSON.stringify(sa.mesocycle || null));
    APP.logs = StandaloneStore.read("logs", null) || JSON.parse(JSON.stringify(sa.logs || []));
    const saSs = sa.session_state || {};
    if (!studioStorage.getItem("apex_checked_v4") && saSs.checked) {
      APP.checked = { ...saSs.checked };
      studioStorage.setItem("apex_checked_v4", JSON.stringify(APP.checked));
    }
    if (!studioStorage.getItem("apex_telem_v4") && saSs.telemetry) {
      APP.telemetry = { ...saSs.telemetry };
      studioStorage.setItem("apex_telem_v4", JSON.stringify(APP.telemetry));
    }
    const savedAuto = StandaloneStore.read("auto", null);
    if (savedAuto) APP.auto = { ...APP.auto, ...savedAuto };
    else if (saSs.auto) APP.auto = { ...APP.auto, ...saSs.auto };

    rebuildExMap();
    if (!APP.mesocycle || !APP.mesocycle.weeks || !APP.mesocycle.weeks.length) {
      APP.mesocycle = MesoEngine.synthesize(MesoEngine.defaultConfig());
      StandaloneStore.write("mesocycle", APP.mesocycle);
    }
    APP.mesocycle.blueprint = normalizeBlueprint(APP.mesocycle.blueprint);
    APP.draftMeso = JSON.parse(JSON.stringify(APP.mesocycle));

    const todayStr = isoDate(new Date());
    const curWeekIdx = (APP.mesocycle.weeks || []).findIndex(w => todayStr >= w.start_date && todayStr <= w.end_date);
    if (curWeekIdx >= 0) APP.activeWeekIdx = curWeekIdx;

    if (APP.profile && !APP.profile.climb_grade) APP.profile.climb_grade = "f6c";
    if (!studioStorage.getItem("apex_lang") && APP.profile?.lang) APP.lang = APP.profile.lang;
    syncAutoregControlsUI();
    SyncEngine.updateStatusBadge();
    initFilterPills();
    renderAll();
    const glbNote = (window.__APEX_GLB_B64__ && window.__APEX_GLB_B64__.length > 64) ? " · 含医疗GLB" : "";
    toast(`📱 独立离线 OS 已就绪：内置 ${APP.exercises.length} 动作库${glbNote}`);
    return;
  }

  try {
    const data = await apiFetch("/api/bootstrap");
    APP.online = true;
    APP.profile = data.profile || {};
    APP.exercises = data.exercises || [];
    APP.schedules = data.schedules || {};
    APP.logs = data.logs || [];
    APP.mesocycle = data.mesocycle || null;
    serverHadMeso = !!(data.mesocycle && data.mesocycle.weeks && data.mesocycle.weeks.length);
    serverSessionState = data.session_state || null;
    if (data.meta?.lan_url) SyncEngine.lanUrl = data.meta.lan_url;
    if (Array.isArray(data.meta?.all_lan_urls)) SyncEngine.allLanUrls = data.meta.all_lan_urls;
    SyncEngine.saveBootstrapCache(data);
    rebuildExMap();
    if (SyncEngine.pendingCount() > 0) {
      await SyncEngine.flushOutbox(false);
    }
  } catch (err) {
    APP.online = false;
    const cached = await SyncEngine.loadBootstrapCache();
    if (cached) {
      APP.profile = cached.profile || {};
      APP.exercises = cached.exercises || [];
      APP.schedules = cached.schedules || {};
      APP.logs = cached.logs || [];
      APP.mesocycle = cached.mesocycle || null;
      serverSessionState = cached.session_state || null;
      if (cached.meta?.lan_url) SyncEngine.lanUrl = cached.meta.lan_url;
      rebuildExMap();
      toast("📱 离线缓存模式已就绪：已加载本地最新数据");
    } else {
      toast("⚠️ 未连后端且无本地缓存，请运行 start_lan.bat 后刷新一次");
    }
  }

  // Apply authoritative backend session_state (so PC and iPhone ALWAYS show the exact same checkoffs & per-set data!)
  if (serverSessionState && typeof serverSessionState === "object") {
    APP.checked = { ...(serverSessionState.checked || {}) };
    APP.telemetry = { ...(serverSessionState.telemetry || {}) };
    if (serverSessionState.auto) APP.auto = { ...APP.auto, ...serverSessionState.auto };
    studioStorage.setItem("apex_checked_v4", JSON.stringify(APP.checked));
    studioStorage.setItem("apex_telem_v4", JSON.stringify(APP.telemetry));
  }

  const ob = SyncEngine.loadOutbox();
  if (ob.mesocycle && ob.mesocycle.weeks) APP.mesocycle = ob.mesocycle;
  if (ob.profile && ob.profile.bw) APP.profile = ob.profile;
  if (ob.session_state) {
    APP.checked = { ...APP.checked, ...(ob.session_state.checked || {}) };
    APP.telemetry = { ...APP.telemetry, ...(ob.session_state.telemetry || {}) };
    if (ob.session_state.auto) APP.auto = { ...APP.auto, ...ob.session_state.auto };
  }
  if (ob.logs.length) {
    const seen = new Set(APP.logs.map(l => l.log_id));
    ob.logs.forEach(ol => { if (!seen.has(ol.log_id)) APP.logs.unshift(ol); });
  }

  if (!APP.mesocycle) {
    try {
      const saved = JSON.parse(studioStorage.getItem("apex_mesocycle_v4") || "null");
      if (saved && saved.weeks && saved.weeks.length) APP.mesocycle = saved;
    } catch {}
  }
  if (!APP.mesocycle || !APP.mesocycle.weeks || !APP.mesocycle.weeks.length) {
    APP.mesocycle = MesoEngine.synthesize(MesoEngine.defaultConfig());
  }
  APP.mesocycle.blueprint = normalizeBlueprint(APP.mesocycle.blueprint);
  APP.draftMeso = JSON.parse(JSON.stringify(APP.mesocycle));

  // CRITICAL: If backend had no mesocycle.json yet, push immediately so PC and iPhone NEVER diverge!
  if (APP.online && !serverHadMeso) {
    await persistMesocycle();
  }

  // Auto-focus the mesocycle week containing today's local date!
  const todayStr = isoDate(new Date());
  const curWeekIdx = (APP.mesocycle.weeks || []).findIndex(w => todayStr >= w.start_date && todayStr <= w.end_date);
  if (curWeekIdx >= 0) APP.activeWeekIdx = curWeekIdx;

  if (APP.profile && !APP.profile.climb_grade) APP.profile.climb_grade = "f6c";
  if (!studioStorage.getItem("apex_lang") && APP.profile?.lang) APP.lang = APP.profile.lang;
  syncAutoregControlsUI();
  SyncEngine.updateStatusBadge();
  initFilterPills();
  renderAll();
}

function rebuildExMap() {
  const existingIds = new Set(APP.exercises.map(e => e.id));
  let insPos = 0;
  APP.exercises.forEach((e, i) => { if (e.tier !== "extended") insPos = i + 1; });
  BUILTIN_UPPER_BONE_EXERCISES.forEach(seed => {
    if (!existingIds.has(seed.id)) {
      APP.exercises.splice(insPos++, 0, JSON.parse(JSON.stringify(seed)));
      existingIds.add(seed.id);
    }
  });
  APP.exMap = {};
  let v2Count = 0;
  APP.exercises.forEach(e => {
    if (e.schema_version === 2) v2Count++;
    SchemaV2.ensure(e);
    APP.exMap[e.id] = e;
  });
  APP.schemaV2MigratedCount = v2Count;
  document.getElementById("navExCount").textContent = APP.exercises.length;
}
function loadLocalState() {
  try { APP.checked = JSON.parse(studioStorage.getItem("apex_checked_v4") || "{}"); } catch { APP.checked = {}; }
  try { APP.telemetry = JSON.parse(studioStorage.getItem("apex_telem_v4") || "{}"); } catch { APP.telemetry = {}; }
}
let _ssSyncTimer = null;
function saveLocalState() {
  studioStorage.setItem("apex_checked_v4", JSON.stringify(APP.checked));
  studioStorage.setItem("apex_telem_v4", JSON.stringify(APP.telemetry));
  if (isStandalone()) {
    StandaloneStore.write("auto", APP.auto);
    return;
  }
  const payload = { checked: APP.checked, telemetry: APP.telemetry, auto: APP.auto, _replace: true };
  if (_ssSyncTimer) clearTimeout(_ssSyncTimer);
  _ssSyncTimer = setTimeout(async () => {
    try {
      await apiFetch("/api/session_state", { method: "PUT", body: JSON.stringify(payload) });
      APP.online = true;
      SyncEngine.updateStatusBadge();
    } catch {
      APP.online = false;
      SyncEngine.queueSessionState({ checked: APP.checked, telemetry: APP.telemetry, auto: APP.auto });
    }
  }, 260);
}
async function persistMesocycle() {
  studioStorage.setItem("apex_mesocycle_v4", JSON.stringify(APP.mesocycle));
  if (isStandalone()) {
    StandaloneStore.write("mesocycle", APP.mesocycle);
    return;
  }
  try {
    await apiFetch("/api/mesocycle", { method: "PUT", body: JSON.stringify(APP.mesocycle) });
    APP.online = true;
    SyncEngine.updateStatusBadge();
  } catch {
    APP.online = false;
    SyncEngine.queueMesocycle(APP.mesocycle);
  }
}

/* =========================================================
   DYNAMIC PR & LOAD CALCULATION ENGINE
   ========================================================= */
function roundTo(val, step) { return (!step || step <= 0) ? Math.round(val) : Math.round(val / step) * step; }
function formatPace(totalSec) {
  const s = Math.max(60, Math.round(totalSec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}/500m`;
}
function calcNumericWeight(ex, loadDelta = 0) {
  const f = ex.load_formula || {}, p = APP.profile;
  if (!p || !p.bw) return 0;
  if (f.type === "pr") return roundTo(Number(p[f.base] || 0) * Math.max(0.4, (f.pct || 0.8) + loadDelta), f.round || 2.5);
  if (f.type === "bw") return roundTo(p.bw * (f.pct || 0), f.round || 1);
  if (f.type === "pullup") return roundTo(Number(p[f.base] || 20) * Math.max(0.3, (f.pct || 0.6) + loadDelta), f.round || 2.5);
  return 0;
}
function calcTargetLoad(ex, loadDelta = 0) {
  const f = ex.load_formula || {}, p = APP.profile;
  if (!p || !p.bw) return formatLoadLabelEn(ex, f.label || "RPE 8");
  if (f.type === "pr") {
    const baseVal = Number(p[f.base] || 0);
    if (!baseVal) return t("需填写 PR", "Set PR");
    const effPct = Math.max(0.4, (f.pct || 0.8) + loadDelta);
    return `${roundTo(baseVal * effPct, f.round || 2.5)} ${formatUnitEn(f.unit || "kg")} (${Math.round(effPct * 100)}% PR)`;
  }
  if (f.type === "bw") return !f.pct ? formatLoadLabelEn(ex, f.label || t("自重", "Bodyweight")) : `${roundTo(p.bw * f.pct, f.round || 1)} ${formatUnitEn(f.unit || "kg")} (${Math.round(f.pct * 100)}% BW)`;
  if (f.type === "pullup") return `+${roundTo(Number(p[f.base] || 20) * Math.max(0.3, (f.pct || 0.6) + loadDelta), f.round || 2.5)} kg ${t("负重", "Added")}`;
  if (f.type === "hang") {
    const maxTotal = p.bw * ((p.max_hang_20mm_pct_bw || 135) / 100);
    const targetTotal = maxTotal * (f.pct || 0.4);
    if (f.mode === "foot_on_floor") return t(`约 ${Math.round(targetTotal)} kg 双脚踩地下拉力 (${Math.round(f.pct * 100)}%)`, `~${Math.round(targetTotal)} kg foot-on-floor pull (${Math.round(f.pct * 100)}%)`);
    const diff = roundTo(targetTotal - p.bw, 1);
    return diff >= 0 ? t(`自重 +${diff} kg (${Math.round(f.pct * 100)}% MVC)`, `BW +${diff} kg (${Math.round(f.pct * 100)}% MVC)`) : t(`滑轮减重 ${Math.abs(diff)} kg`, `Pulley Assist -${Math.abs(diff)} kg`);
  }
  if (f.type === "hr") { const hr = Number(p.hr_max || 187); return `${Math.round(hr * (f.pct_low || 0.65))}-${Math.round(hr * (f.pct_high || 0.72))} bpm`; }
  if (f.type === "pace") return formatPace(Number(p.c2_2k_pace_sec || 120) + (f.offset_sec || 0));
  return formatLoadLabelEn(ex, f.label || "RPE 8");
}

/* =========================================================
   AUTOREGULATION & TAB 1: ADAPTIVE WEEKLY SCHEDULE
   ========================================================= */
function getReadinessState() {
  const { hrv, vbt, pulley, patellar } = APP.auto;
  if (hrv === "red" || vbt === "severe" || pulley >= 3 || patellar >= 4) return "red";
  if (hrv === "yellow" || vbt === "mild" || pulley === 2 || patellar >= 2) return "yellow";
  return "green";
}

function setAuto(key, val, btnEl) {
  APP.auto[key] = val;
  if (key === "hrv") {
    const map = { green: ["绿灯", "var(--emerald)", "active-green"], yellow: ["黄灯", "var(--amber)", "active-amber"], red: ["红灯", "var(--crimson)", "active-red"] };
    document.getElementById("lblHrv").textContent = map[val][0];
    document.getElementById("lblHrv").style.color = map[val][1];
    btnEl.parentElement.querySelectorAll(".pill").forEach(b => b.className = "pill");
    btnEl.classList.add(map[val][2]);
  }
  if (key === "vbt") {
    const map = { normal: ["正常", "var(--emerald)", "active-green"], mild: ["掉>0.06m/s", "var(--amber)", "active-amber"], severe: ["掉>20%", "var(--crimson)", "active-red"] };
    document.getElementById("lblVbt").textContent = map[val][0];
    document.getElementById("lblVbt").style.color = map[val][1];
    btnEl.parentElement.querySelectorAll(".pill").forEach(b => b.className = "pill");
    btnEl.classList.add(map[val][2]);
  }
  if (key === "pulley") document.getElementById("lblPulley").textContent = `${val} / 10`;
  if (key === "patellar") document.getElementById("lblPatellar").textContent = `${val} / 10`;
  saveLocalState();
  renderSchedule();
}

function selectActiveWeek(idx) {
  APP.activeWeekIdx = Math.max(0, Math.min(APP.mesocycle.weeks.length - 1, idx));
  renderSchedule();
}

function renderSchedule() {
  const meso = APP.mesocycle;
  if (!meso || !meso.weeks || !meso.weeks.length) return;
  if (APP.activeWeekIdx >= meso.weeks.length) APP.activeWeekIdx = 0;
  const wk = meso.weeks[APP.activeWeekIdx];

  document.getElementById("activeMesoHeader").textContent = isEn() ? `🎛️ ${DOM_I18N.toEn(meso.name)} · Week ${wk.week_num}/${meso.weeks.length} (Wk ${wk.ab} · ${phaseLabel(wk.phase_name)})` : `🎛️ ${meso.name} · 第 ${wk.week_num}/${meso.weeks.length} 周 (${wk.ab}周 · ${wk.phase_name})`;
  const extNote = meso.extended_weeks > 0 ? ` (已动态顺延 +${meso.extended_weeks} 周至 ${meso.effective_end_date || meso.weeks[meso.weeks.length - 1].end_date})` : "";
  document.getElementById("mesoDateMeta").textContent = isEn() ? `📅 Cycle: ${meso.start_date} → ${meso.effective_end_date || meso.end_date} (${meso.weeks.length} wks)${meso.extended_weeks > 0 ? ` (+${meso.extended_weeks}wk ext.)` : ""} | This Wk: ${fmtMD(wk.start_date)}–${fmtMD(wk.end_date)}` : `📅 周期区间：${meso.start_date} → ${meso.effective_end_date || meso.end_date} (共 ${meso.weeks.length} 周)${extNote} | 本周：${fmtMD(wk.start_date)}–${fmtMD(wk.end_date)}`;
  document.getElementById("mesoPrioSummary").textContent = DOMAIN_META.map(d => `${d.key.toUpperCase()}:${meso.priorities[d.key]}`).join(" · ");
  renderPocketBar(wk);
  weeklyStrip(wk);
  FocusPlan.renderWeek(wk);
  renderDisruptionStrip("scheduleDisruptionStrip", meso.disruptions || [], "active");

  const todayDayIdx = (new Date().getDay() + 6) % 7;
  const dfBar = document.getElementById("dayFilterBar");
  if (dfBar) {
    dfBar.innerHTML = `<button type="button" class="df-pill ${APP.dayFilter === "all" && !APP.pocketMode ? "active" : ""}" onclick="APP.pocketMode=false; studioStorage.setItem('apex_pocket_mode','0'); applyPocketModeClass(); selectDayFilter('all')">${t("📋 全部7天","📋 All 7 Days")}</button>` +
      WEEKDAY_NAMES.map((dn, idx) => {
        const isAct = (APP.pocketMode ? idx === APP.pocketDayIdx : APP.dayFilter === idx);
        return `<button type="button" class="df-pill ${isAct ? "active" : ""} ${idx === todayDayIdx ? "today-dot" : ""}" onclick="selectDayFilter(${idx})">${wkName(idx)}</button>`;
      }).join("");
  }

  document.getElementById("weekSelectorPills").innerHTML = meso.weeks.map((w, idx) => {
    const ds = w.dis_summary || {};
    const disIcon = ds.illDays ? "🤒" : (ds.travelDays ? "✈️" : (ds.rampDays ? "🔄" : (w.is_deload ? "🌿" : "")));
    const activeCls = idx === APP.activeWeekIdx
      ? (ds.illDays ? "active-red" : (ds.rampDays ? "active-amber" : (w.is_deload ? "active-green" : "active")))
      : "";
    return `<button class="pill ${activeCls}" onclick="selectActiveWeek(${idx})">W${w.week_num}(${w.ab}) ${fmtMD(w.start_date)} ${disIcon}</button>`;
  }).join("");

  const state = getReadinessState();
  // Pre-scan week for auto-regressable items & already-regressed items
  let weekFlaggedCnt = 0, weekRegressedCnt = 0;
  wk.days.forEach(d => {
    (d.items || []).forEach(it => {
      if (it._orig_before_regress) weekRegressedCnt++;
      const ex = APP.exMap[it.ex_id];
      if (!ex) return;
      const ev = SchemaV2.evaluateAutoreg(ex, it, state, APP.auto);
      if (ev.severity > 0 && ev.regTargetId) weekFlaggedCnt++;
    });
  });

  const banner = document.getElementById("readinessBanner");
  const batchBtns = `
    <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
      ${weekFlaggedCnt > 0 ? `<button class="btn btn-sm ${state === "red" ? "btn-danger" : "btn-amber"}" onclick="regressWeekByAutoreg()">${t("⏬ 本周一键智能退阶","⏬ Auto-Regress Week")} (${weekFlaggedCnt})</button>` : ""}
      ${weekRegressedCnt > 0 ? `<button class="btn btn-sm" onclick="restoreAllRegressions()">${t("↩️ 还原全部退阶","↩️ Restore All")} (${weekRegressedCnt})</button>` : ""}
    </div>
  `;
  if (state === "green") {
    banner.className = "readiness-banner readiness-green";
    banner.innerHTML = `<div><strong>${t("🟢 绿灯满血状态：","🟢 GREEN Ready: ")}</strong>${t(`100% 按 W${wk.week_num} 计划执行。`,`Execute W${wk.week_num} 100% as planned. `)}${formatItemNote(wk.vbt_cutoff)}</div>${batchBtns}`;
  } else if (state === "yellow") {
    banner.className = "readiness-banner readiness-yellow";
    banner.innerHTML = `<div><strong>${t("🟡 黄灯警惕状态：","🟡 YELLOW Caution: ")}</strong>${t("高 CNS 主项保重量减组；骨密度跳深降阶；极限抱石降技术局。支持点击单动作或右侧按 Schema v2 退阶链一键替换。","Keep load & trim high-CNS sets; regress drop jumps & limit bouldering. Use 1-click Schema v2 regression.")}</div>${batchBtns}`;
  } else {
    banner.className = "readiness-banner readiness-red";
    banner.innerHTML = `<div><strong>${t("🔴 红灯熔断触发：","🔴 RED Override: ")}</strong>${t("已标记全部高 CNS / 跳深 / 极限指力与 Projecting！点击右侧按钮按 Schema v2 退阶链一键切换为安全恢复替代项。","High-CNS, plyos, max hangs & projecting flagged! Use 1-click Schema v2 regression to switch to safe recovery swaps.")}</div>${batchBtns}`;
  }

  const audit = auditWeek(wk);
  document.getElementById("radarGrid").innerHTML = `
    <div class="radar-card"><div class="radar-val">${audit.rtsCentral} <span style="font-size:11px;color:var(--muted);">/ ${audit.rtsPeripheral}</span></div><div class="radar-lbl">${t("RTS 中枢(CS) / 外周(PS) 应力","RTS Central / Peripheral Stress")}</div></div>
    <div class="radar-card"><div class="radar-val">${audit.estSrpe}</div><div class="radar-lbl">${t("本周预估 Foster sRPE","Est. Weekly Foster sRPE")}</div></div>
    <div class="radar-card"><div class="radar-val">${audit.muscles.chest} / ${audit.muscles.back}</div><div class="radar-lbl">${t("胸 / 背(含攀岩) 有效组","Chest / Back (+Climb) Sets")}</div></div>
    <div class="radar-card"><div class="radar-val">${audit.muscles.shoulder} / ${Math.round((audit.muscles.quads + audit.muscles.post)*10)/10}</div><div class="radar-lbl">${t("肩 / 下肢 有效组","Delts / Lower Sets")}</div></div>
    <div class="radar-card"><div class="radar-val">${audit.boneLowerContacts} <span style="font-size:12px;color:var(--muted);">/ ${audit.boneUpperContacts}</span></div><div class="radar-lbl">${t("🦴 骨密度冲击 (下肢 / 上肢次)","🦴 Bone Impacts (Lower / Upper)")}</div></div>
    <div class="radar-card"><div class="radar-val">${audit.z2Min}m / ${audit.hiMin}m</div><div class="radar-lbl">${t("心肺 Z2 / Z4-Z5 时长","Cardio Z2 / Z4-5 Min")}</div></div>
  `;

  document.getElementById("weekGrid").innerHTML = wk.days.map((d, dIdx) => {
    if (APP.pocketMode && dIdx !== APP.pocketDayIdx) return "";
    if (!APP.pocketMode && APP.dayFilter !== "all" && dIdx !== APP.dayFilter) return "";
    let hasColdConflict = false;
    const dayDate = addDays(wk.start_date, dIdx);

    const itemsHtml = d.items.map((item, iIdx) => {
      const ex = APP.exMap[item.ex_id];
      if (!ex) return "";
      if (ex.cold_conflict) hasColdConflict = true;

      const ev = SchemaV2.evaluateAutoreg(ex, item, state, APP.auto);
      const { adjSets, aborted, warnMsg, regTargetId } = ev;
      const regTargetEx = regTargetId ? APP.exMap[regTargetId] : null;
      const regActionHtml = regTargetEx
        ? `<button type="button" class="reg-btn ${aborted ? "red" : ""}" onclick="event.stopPropagation(); regressScheduleItem(${dIdx}, ${iIdx}, '${regTargetId}')">${t("⏬ 一键退阶 → ","⏬ Regress → ")}${exName(regTargetEx)}</button>`
        : "";
      const undoRegHtml = item._orig_before_regress
        ? `<button type="button" class="reg-btn undo" onclick="event.stopPropagation(); restoreRegressedItem(${dIdx}, ${iIdx})">${t("↩️ 还原原动作","↩️ Restore")} (${exName(APP.exMap[item._orig_before_regress.ex_id]) || item._orig_before_regress.ex_id})</button>`
        : "";

      const key = `${meso.meso_id}_w${APP.activeWeekIdx}_d${dIdx}_i${iIdx}`;
      const isDone = !!APP.checked[key];
      const tel = APP.telemetry[key];
      const loadStr = calcTargetLoad(ex, item.load_delta || 0);
      const strapBadge = ex.grip_load === "强制助力带" ? `<span class="badge" style="color:#fde68a;border-color:#f59e0b;">${t("🔒助力带","🔒Straps")}</span>` : "";
      const timerBtn = ex.timer ? `<button class="btn btn-sm" title="计时器" onclick="event.stopPropagation(); quickLaunchTimer('${ex.id}')">⏱️</button>` : "";
      const hasPerSet = !!(tel && (Array.isArray(tel.sets_data) || tel.weight !== undefined || tel.reps !== undefined));
      const normRec = hasPerSet ? SetEngine.ensureRecord(ex, item, tel, adjSets) : null;
      const calcM = normRec ? SetEngine.computeMetrics(ex, item, normRec) : null;
      const isInlineOpen = !!APP.expandedInlineSets[key];

      const telemHtml = calcM ? `
        <div class="set-chips-row">
          ${normRec.sets_data.map((s, si) => `<span class="set-chip ${s.done ? "done" : ""}">${s.done ? "✓" : ""}S${si + 1}: ${s.weight > 0 ? s.weight + "×" : ""}${s.reps}${s.mv ? " @" + s.mv : ""}${s.rpe ? " R" + s.rpe : ""}</span>`).join("")}
        </div>
        <div class="ex-telem">
          ${t("📊 自动汇总: 已完","📊 Auto:")} ${calcM.done_sets}/${calcM.total_sets}${t("组","s")}
          ${calcM.tonnage_kg > 0 ? ` · ${t("吨位","Vol")} ${calcM.tonnage_kg.toLocaleString()}kg` : ""}
          ${calcM.best_e1rm > 0 ? ` · ${t("顶组","Top")} ${calcM.top_set_str} (e1RM ${calcM.best_e1rm}kg)` : ""}
          ${calcM.avg_mv ? ` · ${t("均速","Avg MV")} ${calcM.avg_mv}m/s (${t("峰","Pk")} ${calcM.peak_mv})` : ""}
          ${calcM.max_vloss !== null ? ` · ${t("最大VL","Max VL")} ${calcM.max_vloss}%` : ""}
          ${calcM.avg_rpe ? ` · ${t("均RPE","Avg RPE")} ${calcM.avg_rpe}` : ""}
          ${normRec.climb_note ? ` · ${normRec.climb_note}` : ""}
        </div>
      ` : "";

      let inlineTableHtml = "";
      if (isInlineOpen) {
        const iRec = normRec || SetEngine.ensureRecord(ex, item, tel, adjSets);
        const im = calcM || SetEngine.computeMetrics(ex, item, iRec);
        const allDone=im.done_sets===im.total_sets;
        const fields=[
          ["weight","kg","kg",0.5,0],
          ["reps","次/秒","Reps/s",1,0],
          ["rpe","RPE","RPE",0.5,1,10]
        ];
        inlineTableHtml = `
          <div class="inline-sets-box quick-sets" id="quick-sets-${dIdx}-${iIdx}">
            <div class="quick-sets-head">
              <strong>${t("逐组记录","Set log")}</strong>
              <span>${t("已完成","Done")} ${im.done_sets}/${im.total_sets}</span>
            </div>
            <progress class="sets-progress" aria-label="${t('完成组数','Completed sets')}" max="${im.total_sets||1}" value="${im.done_sets}"></progress>
            <div class="quick-set-line quick-set-labels" aria-hidden="true">
              <span>${t("组","Set")}</span>
              ${fields.map(([,zh,en])=>`<span>${t(zh,en)}</span>`).join("")}<span></span>
            </div>
            ${iRec.sets_data.map((set,si)=>`
              <div class="quick-set-line ${set.done?"set-row-done":""}">
                <label class="quick-set-check">
                  <input type="checkbox" ${set.done?"checked":""} aria-label="${t("完成第 "+(si+1)+" 组","Complete set "+(si+1))}"
                    onchange="updateInlineSetField(${dIdx}, ${iIdx}, ${si}, 'done', this.checked)" />
                  <span>${set.done?"✓":si+1}</span>
                </label>
                ${fields.map(([key,zh,en,step,min,max])=>`
                  <input type="number" class="set-inp" aria-label="${t("第 "+(si+1)+" 组 · "+zh,"Set "+(si+1)+" · "+en)}"
                    step="${step}" min="${min}" ${max?'max="'+max+'"':""} value="${set[key]??""}" placeholder="—"
                    data-previous="${iRec.sets_data[si-1]?.[key]??""}"
                    onchange="updateInlineSetField(${dIdx}, ${iIdx}, ${si}, '${key}', this.value)" />`).join("")}
                <button type="button" class="btn quick-remove" ${iRec.sets_data.length===1?"disabled":""}
                  aria-label="${t("删除第 "+(si+1)+" 组","Remove set "+(si+1))}" onclick="removeInlineSetRow(${dIdx}, ${iIdx}, ${si})">×</button>
              </div>`).join("")}
            <div class="quick-set-actions">
              <button type="button" class="btn btn-primary" onclick="addInlineSetRow(${dIdx}, ${iIdx})">${t("＋ 复制末组","+ Repeat last")}</button>
              <button type="button" class="btn" onclick="markAllInlineSetsDone(${dIdx}, ${iIdx})">${allDone?t("取消全选","Clear all"):t("全部完成","Mark all done")}</button>
              <button type="button" class="btn quick-details" onclick="openTelemModal(${dIdx}, ${iIdx})">${t("完整记录","Full log")}</button>
            </div>
          </div>`;
      }

      return `
        <div class="ex-row ${isDone ? "done" : ""} ${aborted ? "aborted" : ""}">
          <div class="ex-row-top">
            <div class="ex-check-wrap">
              <input type="checkbox" class="ex-check" ${isDone ? "checked" : ""} onchange="toggleCheck('${key}')" />
              <div style="flex:1; min-width:0;">
                <div class="ex-link" onclick="openDrawer('${ex.id}')"><span>${exName(ex)}</span>${strapBadge}</div>
                <div class="ex-meta"><span>${adjSets}${isEn() ? (adjSets === 1 ? " set" : " sets") : "组"} × ${formatItemReps(item.reps)}</span><span>🎯 ${loadStr}</span></div>
                ${isInlineOpen?"":telemHtml}
                ${item.note ? `<div class="ex-note">${formatItemNote(item.note)}</div>` : ""}
                ${warnMsg ? `<div class="${aborted ? "ex-danger" : "ex-warn"}">${warnMsg}</div>` : ""}
                <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:5px;">
                  <button type="button" class="btn btn-sm ${isInlineOpen ? "btn-primary" : ""}" aria-expanded="${isInlineOpen}" aria-controls="quick-sets-${dIdx}-${iIdx}" onclick="toggleInlineSets(${dIdx}, ${iIdx})">
                    ${isInlineOpen ? t("▴ 收起逐组","▴ Hide Sets") : `${t("📊 逐组录入","📊 Log Sets")}${calcM ? ` (${calcM.done_sets}/${calcM.total_sets})` : ""}`}
                  </button>
                  ${regActionHtml}${undoRegHtml}
                </div>
                              </div>
            </div>
            <div class="exercise-actions">
              ${timerBtn}
              <details class="exercise-menu">
                <summary class="btn" aria-label="${t("动作操作","Exercise actions")}">•••</summary>
                <div>
                  <button type="button" class="btn" onclick="openTelemModal(${dIdx}, ${iIdx})">${t("完整记录","Full log")}</button>
                  <button type="button" class="btn" onclick="openSwapModal(${dIdx}, ${iIdx})">${t("替换动作","Replace")}</button>
                  <button type="button" class="btn" onclick="removeScheduleItem(${dIdx}, ${iIdx})">${t("移除动作","Remove")}</button>
                </div>
              </details>
            </div>
          </div>
          ${inlineTableHtml}
        </div>
      `;
    }).join("");

    const tagCls = d.tag.includes("HIGH") || d.tag.includes("FULL") ? "tag-high" : (d.tag.includes("REC") || d.tag.includes("REST") || d.tag.includes("TENDON") || d.tag.includes("DELOAD") ? "tag-rec" : (d.tag.includes("CLIMB") ? "tag-climb" : ""));
    const coldTip = hasColdConflict ? `<span style="color:#93c5fd;">${t("❄️ 避课后4-6h冰浴","❄️ Avoid cold 4–6h post")}</span>` : "";

    const disCardCls = d.dis_kind ? `day-${d.dis_kind}` : "";
    const disBannerHtml = d.dis_banner ? `<div class="day-dis-banner ${d.dis_kind || ""}">${d.dis_banner}</div>` : "";
    return `
      <div class="day-card ${disCardCls}">
        <div class="day-head">
          <div>
            <div class="day-name">${wkName(dIdx)} <span style="font-size:11px; color:var(--muted); font-family:var(--mono); font-weight:400;">${fmtMD(dayDate)}</span></div>
            <div class="day-title">${dayTitleLbl(d)}</div>
          </div>
          <span class="tag-badge ${tagCls}">${d.tag}</span>
        </div>
        ${disBannerHtml}
        <div class="day-items">${itemsHtml}</div>
        <div class="day-foot">
          <div style="flex:1;">🔋 ${dayRecoveryLbl(d)} ${coldTip}</div>
          <div style="display:flex; gap:5px; flex-wrap:wrap;">
            ${d.items.some(it => { const ex = APP.exMap[it.ex_id]; if (!ex) return false; const ev = SchemaV2.evaluateAutoreg(ex, it, state, APP.auto); return ev.severity > 0 && ev.regTargetId; })
              ? `<button class="btn btn-sm ${state === "red" ? "btn-danger" : "btn-amber"}" onclick="regressDayByAutoreg(${dIdx})">${t("⏬ 本日退阶","⏬ Regress Day")}</button>` : ""}
            <button class="btn btn-sm" onclick="openSwapModal(${dIdx}, -1)">${t("＋ 加","+ Add")}</button>
            <button class="btn btn-sm btn-emerald" onclick="openSettleModal(${dIdx}, '${dayDate}')">${t("💾 结算本日","💾 Log Day")}</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function toggleCheck(key) { APP.checked[key] = !APP.checked[key]; saveLocalState(); renderSchedule(); }
function removeScheduleItem(dIdx, iIdx) {
  APP.mesocycle.weeks[APP.activeWeekIdx].days[dIdx].items.splice(iIdx, 1);
  renderSchedule(); persistMesocycle(); toast("已移除动作并保存至本周期");
}

function applyRegressionToItemObj(item, targetId, stateLabel) {
  const targetEx = APP.exMap[targetId];
  if (!targetEx) return false;
  const orig = item._orig_before_regress || {
    ex_id: item.ex_id, sets: item.sets, reps: item.reps,
    load_delta: item.load_delta || 0, rpe: item.rpe || 7.8,
    vl: item.vl || 14, note: item.note || "", is_primary: !!item.is_primary, is_bone: !!item.is_bone
  };
  const oldEx = APP.exMap[item.ex_id];
  const newReps = (targetEx.default_rx || "").split("|")[0].replace(/^\d+组\s*×\s*/, "").trim() || item.reps;
  const newSets = targetEx.cns_load === "低"
    ? Math.max(1, Math.min(3, item.sets || 2))
    : Math.max(2, Math.round((item.sets || 3) * 0.7));

  item.ex_id = targetId;
  item.sets = newSets;
  item.reps = newReps;
  item.load_delta = -0.05;
  item.rpe = Math.min(7.5, item.rpe || 7.5);
  item.is_bone = (targetEx.domains || []).includes("bone");
  item.note = `⏬ ${stateLabel}退阶自「${oldEx ? oldEx.name : orig.ex_id}」${targetEx.vbt_target ? " · " + targetEx.vbt_target : ""}`;
  item._orig_before_regress = orig;
  return true;
}

function regressScheduleItem(dIdx, iIdx, targetId) {
  const wk = APP.mesocycle.weeks[APP.activeWeekIdx];
  const item = wk.days[dIdx].items[iIdx];
  const stMap = { red: "红灯熔断", yellow: "黄灯警惕", green: "主动" };
  const label = APP.auto.pulley >= 3 ? "滑轮护指" : (APP.auto.patellar >= 2 ? "护膝" : stMap[getReadinessState()]);
  if (applyRegressionToItemObj(item, targetId, label)) {
    renderSchedule();
    persistMesocycle();
    toast(`⏬ 已一键退阶为「${APP.exMap[targetId].name}」，随时可点击还原！`);
  }
}

function restoreRegressedItem(dIdx, iIdx) {
  const wk = APP.mesocycle.weeks[APP.activeWeekIdx];
  const item = wk.days[dIdx].items[iIdx];
  if (!item || !item._orig_before_regress) return;
  const orig = item._orig_before_regress;
  Object.assign(item, orig);
  delete item._orig_before_regress;
  renderSchedule();
  persistMesocycle();
  toast(`↩️ 已还原为原动作「${APP.exMap[item.ex_id]?.name || item.ex_id}」`);
}

function regressDayByAutoreg(dIdx) {
  const wk = APP.mesocycle.weeks[APP.activeWeekIdx];
  const day = wk.days[dIdx];
  const state = getReadinessState();
  const label = APP.auto.pulley >= 3 ? "滑轮护指" : (APP.auto.patellar >= 2 ? "护膝" : (state === "red" ? "红灯熔断" : "黄灯警惕"));
  let cnt = 0;
  day.items.forEach(item => {
    const ex = APP.exMap[item.ex_id];
    if (!ex) return;
    const ev = SchemaV2.evaluateAutoreg(ex, item, state, APP.auto);
    if (ev.severity > 0 && ev.regTargetId) {
      if (applyRegressionToItemObj(item, ev.regTargetId, label)) cnt++;
    }
  });
  if (cnt > 0) {
    renderSchedule();
    persistMesocycle();
    toast(`⏬ ${day.day} 已完成 ${cnt} 项一键智能退阶并重算负荷！`);
  } else {
    toast("本日暂无需要退阶的高危项目");
  }
}

function regressWeekByAutoreg() {
  const wk = APP.mesocycle.weeks[APP.activeWeekIdx];
  const state = getReadinessState();
  const label = APP.auto.pulley >= 3 ? "滑轮护指" : (APP.auto.patellar >= 2 ? "护膝" : (state === "red" ? "红灯熔断" : "黄灯警惕"));
  let cnt = 0;
  wk.days.forEach(day => {
    day.items.forEach(item => {
      const ex = APP.exMap[item.ex_id];
      if (!ex) return;
      const ev = SchemaV2.evaluateAutoreg(ex, item, state, APP.auto);
      if (ev.severity > 0 && ev.regTargetId) {
        if (applyRegressionToItemObj(item, ev.regTargetId, label)) cnt++;
      }
    });
  });
  if (cnt > 0) {
    renderSchedule();
    persistMesocycle();
    toast(`⏬ W${wk.week_num} 已一键智能退阶 ${cnt} 项高危动作，恢复绿灯后可一键还原！`);
  }
}

function restoreAllRegressions() {
  const wk = APP.mesocycle.weeks[APP.activeWeekIdx];
  let cnt = 0;
  wk.days.forEach(day => {
    day.items.forEach(item => {
      if (item._orig_before_regress) {
        const orig = item._orig_before_regress;
        Object.assign(item, orig);
        delete item._orig_before_regress;
        cnt++;
      }
    });
  });
  if (cnt > 0) {
    renderSchedule();
    persistMesocycle();
    toast(`↩️ 已一键还原 W${wk.week_num} 全部 ${cnt} 项原动作！`);
  }
}

/* =========================================================
   TELEMETRY MODAL & STRUCTURED DAY SETTLEMENT MODAL (Foster sRPE)
   ========================================================= */
function openTelemModal(dIdx, iIdx) {
  const meso = APP.mesocycle, wk = meso.weeks[APP.activeWeekIdx], item = wk.days[dIdx].items[iIdx], ex = APP.exMap[item.ex_id];
  if (!ex) return;
  const key = `${meso.meso_id}_w${APP.activeWeekIdx}_d${dIdx}_i${iIdx}`;
  const rec = JSON.parse(JSON.stringify(SetEngine.ensureRecord(ex, item, APP.telemetry[key])));
  APP.telemContext = { dIdx, iIdx, key, ex, item, rec };
  document.getElementById("telemTitle").textContent = `${t("📊 逐组实测录入：","📊 Per-Set Logger: ")}${exName(ex)}`;
  document.getElementById("telemSub").textContent = isEn() ? `Rx: ${item.sets} ${item.sets === 1 ? "set" : "sets"} × ${formatItemReps(item.reps)} · Target ${calcTargetLoad(ex, item.load_delta || 0)}` : `计划处方：${item.sets}组 × ${item.reps} · 目标 ${calcTargetLoad(ex, item.load_delta || 0)}`;
  document.getElementById("tCardioMin").value = rec.cardio_min ?? 0;
  document.getElementById("tClimbNote").value = rec.climb_note ?? "";
  renderTelemModalSets();
  document.getElementById("telemModalBackdrop").classList.add("open");
}

function renderTelemModalSets() {
  const { ex, item, rec } = APP.telemContext;
  const m = SetEngine.computeMetrics(ex, item, rec);
  document.getElementById("telemAutoKpi").innerHTML = `
    <span>完成: <strong>${m.done_sets}/${m.total_sets}组</strong></span>
    <span>总次数: <strong>${m.total_reps}</strong> (均${m.avg_reps}/组)</span>
    ${m.tonnage_kg > 0 ? `<span>精确吨位: <strong>${m.tonnage_kg.toLocaleString()} kg</strong> (加权均重 ${m.avg_weight}kg)</span>` : ""}
    ${m.best_e1rm > 0 ? `<span>顶组: <strong>${m.top_set_str}</strong> · 最佳e1RM: <strong>${m.best_e1rm}kg</strong></span>` : ""}
    ${m.avg_mv ? `<span>VBT均速: <strong>${m.avg_mv}m/s</strong> (峰${m.peak_mv})</span>` : ""}
    ${m.max_vloss !== null ? `<span>最大VL: <strong>${m.max_vloss}%</strong></span>` : ""}
    ${m.avg_rpe ? `<span>均RPE: <strong>${m.avg_rpe}</strong></span>` : ""}
    <span>逐组RTS: <strong>CS ${m.rts_central} / PS ${m.rts_peripheral}</strong></span>
  `;
  document.getElementById("telemSetsBody").innerHTML = rec.sets_data.map((s, si) => `
    <tr class="${s.done ? "set-row-done" : ""}">
      <td style="color:var(--muted); font-weight:700;">#${si + 1}</td>
      <td><input type="checkbox" class="set-done-cb" ${s.done ? "checked" : ""} onchange="modalSetField(${si}, 'done', this.checked)" /></td>
      <td data-field-label="${t("重量 kg","Load kg")}"><input aria-label="${t("重量 kg","Load kg")}" type="number" step="0.5" class="set-inp" value="${s.weight}" oninput="modalSetField(${si}, 'weight', this.value)" /></td>
      <td data-field-label="${t("次数","Reps")}"><input aria-label="${t("次数","Reps")}" type="number" step="1" class="set-inp sm" value="${s.reps}" oninput="modalSetField(${si}, 'reps', this.value)" /></td>
      <td data-field-label="${t("均速 m/s","MV m/s")}"><input aria-label="${t("均速 m/s","MV m/s")}" type="number" step="0.01" class="set-inp mv" value="${s.mv ?? ""}" placeholder="0.42" oninput="modalSetField(${si}, 'mv', this.value)" /></td>
      <td data-field-label="${t("掉速 %","Loss %")}"><input aria-label="${t("掉速 %","Loss %")}" type="number" step="1" class="set-inp sm" value="${s.vloss ?? ""}" placeholder="12" oninput="modalSetField(${si}, 'vloss', this.value)" /></td>
      <td data-field-label="${t("RPE","RPE")}"><input aria-label="${t("RPE","RPE")}" type="number" step="0.5" min="1" max="10" class="set-inp sm" value="${s.rpe ?? ""}" placeholder="8" oninput="modalSetField(${si}, 'rpe', this.value)" /></td>
      <td style="white-space:nowrap;">
        <button type="button" class="btn btn-sm" style="padding:2px 5px;" title="复制此组" onclick="modalCopySetRow(${si})">⧉</button>
        <button type="button" class="btn btn-sm" style="padding:2px 5px;" title="删除此组" onclick="modalRemoveSetRow(${si})">✕</button>
      </td>
    </tr>
  `).join("");
}

function modalSetField(sIdx, field, rawVal) {
  const { ex, item, rec } = APP.telemContext;
  const row = rec.sets_data[sIdx];
  if (!row) return;
  if (field === "done") {
    row.done = !!rawVal;
    if (row.done) beep(740, 0.12, true);
  }
  else if (field === "weight") row.weight = Math.max(0, parseFloat(rawVal) || 0);
  else if (field === "reps") row.reps = Math.max(0, parseInt(rawVal, 10) || 0);
  else if (field === "mv") { const v = parseFloat(rawVal); row.mv = (!isNaN(v) && v > 0) ? v : null; }
  else if (field === "vloss") { const v = parseFloat(rawVal); row.vloss = (!isNaN(v) && v >= 0) ? v : null; }
  else if (field === "rpe") { const v = parseFloat(rawVal); row.rpe = (!isNaN(v) && v > 0) ? Math.min(10, Math.max(1, v)) : null; }
  // Re-compute live KPI strip without losing input focus!
  const m = SetEngine.computeMetrics(ex, item, rec);
  document.getElementById("telemAutoKpi").innerHTML = `
    <span>完成: <strong>${m.done_sets}/${m.total_sets}组</strong></span>
    <span>总次数: <strong>${m.total_reps}</strong> (均${m.avg_reps}/组)</span>
    ${m.tonnage_kg > 0 ? `<span>精确吨位: <strong>${m.tonnage_kg.toLocaleString()} kg</strong> (加权均重 ${m.avg_weight}kg)</span>` : ""}
    ${m.best_e1rm > 0 ? `<span>顶组: <strong>${m.top_set_str}</strong> · 最佳e1RM: <strong>${m.best_e1rm}kg</strong></span>` : ""}
    ${m.avg_mv ? `<span>VBT均速: <strong>${m.avg_mv}m/s</strong> (峰${m.peak_mv})</span>` : ""}
    ${m.max_vloss !== null ? `<span>最大VL: <strong>${m.max_vloss}%</strong></span>` : ""}
    ${m.avg_rpe ? `<span>均RPE: <strong>${m.avg_rpe}</strong></span>` : ""}
    <span>逐组RTS: <strong>CS ${m.rts_central} / PS ${m.rts_peripheral}</strong></span>
  `;
  if (field === "done") renderTelemModalSets();
}

function modalAddSetRow() {
  const { ex, item, rec } = APP.telemContext;
  const last = rec.sets_data[rec.sets_data.length - 1] || SetEngine.makeDefaultSet(ex, item, false);
  rec.sets_data.push({ ...last, done: false, mv: null, vloss: null });
  renderTelemModalSets();
}
function modalCopySetRow(sIdx) {
  const { rec } = APP.telemContext;
  rec.sets_data.splice(sIdx + 1, 0, { ...rec.sets_data[sIdx] });
  renderTelemModalSets();
}
function modalRemoveSetRow(sIdx) {
  const { rec } = APP.telemContext;
  if (rec.sets_data.length <= 1) return toast("至少保留 1 组");
  rec.sets_data.splice(sIdx, 1);
  renderTelemModalSets();
}
function modalMarkAllSetsDone() {
  const { rec } = APP.telemContext;
  rec.sets_data.forEach(s => { s.done = true; });
  renderTelemModalSets();
}
function closeTelemModal() { document.getElementById("telemModalBackdrop").classList.remove("open"); }

function submitTelemForm(ev) {
  ev.preventDefault();
  const { key, ex, item, rec } = APP.telemContext;
  rec.cardio_min = Number(document.getElementById("tCardioMin").value) || 0;
  rec.climb_note = document.getElementById("tClimbNote").value.trim();
  if (!rec.sets_data.some(s => s.done)) {
    rec.sets_data.forEach(s => { s.done = true; });
  }
  const saved = SetEngine.commitRecord(key, ex, item, rec);
  closeTelemModal();
  renderSchedule();
  toast(`✅ 已逐组写入 ${saved.computed.done_sets} 组（吨位 ${saved.computed.tonnage_kg}kg · 最佳e1RM ${saved.computed.best_e1rm || "—"}kg）并双端同步！`);
}

function openSettleModal(dIdx, dayDate) {
  const meso = APP.mesocycle, wk = meso.weeks[APP.activeWeekIdx], day = wk.days[dIdx];
  let checkedCount = 0;
  day.items.forEach((_, iIdx) => { if (APP.checked[`${meso.meso_id}_w${APP.activeWeekIdx}_d${dIdx}_i${iIdx}`]) checkedCount++; });
  if (checkedCount === 0) return toast(t("请先勾选已完成的动作，再结算训练。", "Check completed exercises before logging your session."));
  const hasClimb = day.items.some(it => (it.ex_id || "").includes("boulder"));
  const dayMods = getSlotModules(day);
  const sum = summarizeDayModules(dayMods);
  APP.settleContext = { dIdx, dayDate, checkedCount, hasClimb };

  document.getElementById("settleTitle").textContent = `💾 结算 ${day.day} (${dayDate}) — ${day.title}`;
  document.getElementById("settleSummaryBox").innerHTML = `已勾选完成 <strong style="color:var(--emerald);">${checkedCount} / ${day.items.length}</strong> 项动作 · 当前恢复灯：<strong style="color:var(--cyan);">${getReadinessState().toUpperCase()}</strong> · 滑轮晨僵 ${APP.auto.pulley}/10`;
  const lastSession=APP.logs.find(log=>!log.is_demo && log.date<=dayDate && log.duration_min>0 && log.session_rpe>0);
  document.getElementById("sRpe").value = lastSession?.session_rpe || day.est_rpe || sum.estRpe || 7.5;
  document.getElementById("sDur").value = lastSession?.duration_min || day.est_dur || sum.estDur || 60;
  document.getElementById("sTerrainField").style.display = hasClimb ? "flex" : "none";
  document.getElementById("sTerrain").value = sum.hasClimbPeak ? "overhang" : "vertical";
  document.getElementById("sWhoop").value = "";
  document.getElementById("sNote").value = "";
  updateSettlePreview();
  document.getElementById("settleModalBackdrop").classList.add("open");
  enhanceSettlement();
}
function closeSettleModal() { document.getElementById("settleModalBackdrop").classList.remove("open"); }

function updateSettlePreview() {
  const rpe = Number(document.getElementById("sRpe").value) || 0;
  const dur = Number(document.getElementById("sDur").value) || 0;
  const hasClimb = APP.settleContext?.hasClimb;
  const terrain = hasClimb ? document.getElementById("sTerrain").value : "vertical";
  const mult = hasClimb ? (0.5 + 0.5 * (TERRAIN_MULT[terrain] || 1.0)) : 1.0;
  const srpe = Math.round(rpe * dur * mult);
  document.getElementById("sSrpePreview").textContent = `${srpe} sRPE${hasClimb ? ` (含地形 ${TERRAIN_MULT[terrain]}×)` : ""}`;
}

async function submitSettleForm(ev) {
  ev.preventDefault();
  const { dIdx, dayDate, hasClimb } = APP.settleContext;
  const meso = APP.mesocycle, wk = meso.weeks[APP.activeWeekIdx], day = wk.days[dIdx];
  const sessionRpe = Number(document.getElementById("sRpe").value) || 7;
  const durationMin = Number(document.getElementById("sDur").value) || 60;
  const terrain = hasClimb ? document.getElementById("sTerrain").value : "vertical";
  const terrainMult = hasClimb ? (0.5 + 0.5 * (TERRAIN_MULT[terrain] || 1.0)) : 1.0;
  const srpeLoad = Math.round(sessionRpe * durationMin * terrainMult);
  const whoopStrain = Number(document.getElementById("sWhoop").value) || null;
  const note = document.getElementById("sNote").value.trim();

  const entries = [], vbtRecords = [];
  const muscles = { chest: 0, back: 0, shoulder: 0, quads: 0, post: 0, grip: 0, core: 0 };
  let tonnage = 0, rtsCentral = 0, rtsPeripheral = 0, gripStress = 0, boneContacts = 0, z2Min = 0, hiMin = 0, checkedCount = 0;

  day.items.forEach((it, iIdx) => {
    const key = `${meso.meso_id}_w${APP.activeWeekIdx}_d${dIdx}_i${iIdx}`;
    if (!APP.checked[key]) return;
    checkedCount++;
    const ex = APP.exMap[it.ex_id];
    if (!ex) return;
    const tel = APP.telemetry[key];
    const hasPerSet = !!(tel && Array.isArray(tel.sets_data) && tel.sets_data.length);
    const rec = SetEngine.ensureRecord(ex, it, tel);
    const m = SetEngine.computeMetrics(ex, it, rec);
    const effSets = hasPerSet ? (m.done_sets || m.total_sets) : (it.sets || 1);
    tonnage += m.tonnage_kg;

    const c = analyzeItemContribution(ex, effSets, rec.cardio_min ? `${rec.cardio_min}m` : it.reps, {
      loadDelta: it.load_delta || 0, rpe: m.avg_rpe || it.rpe || sessionRpe, vl: m.max_vloss ?? it.vl ?? 14, terrain
    });
    Object.keys(muscles).forEach(k => muscles[k] += c.muscles[k]);
    // Use exact per-set summed RTS when user recorded per-set data!
    rtsCentral += hasPerSet ? m.rts_central : c.rtsCentral;
    rtsPeripheral += hasPerSet ? m.rts_peripheral : c.rtsPeripheral;
    gripStress += c.gripStress;
    boneContacts += c.boneContacts;
    z2Min += c.z2Min;
    hiMin += c.hiMin;

    if (m.avg_mv || it.is_primary || (ex.domains || []).includes("vbt")) {
      if (m.top_weight > 0) {
        vbtRecords.push({
          ex_id: ex.id, name: ex.name,
          weight: m.top_weight, avg_weight: m.avg_weight,
          sets: effSets, reps: m.top_reps, total_reps: m.total_reps,
          mv: m.avg_mv, peak_mv: m.peak_mv, vloss: m.max_vloss,
          rpe: m.avg_rpe || sessionRpe, e1rm: m.best_e1rm
        });
      }
    }
    entries.push({
      ex_id: ex.id, name: ex.name,
      sets: effSets, reps: m.avg_reps, total_reps: m.total_reps,
      weight: m.top_weight, avg_weight: m.avg_weight, tonnage_kg: m.tonnage_kg, best_e1rm: m.best_e1rm,
      mv: m.avg_mv, peak_mv: m.peak_mv, vloss: m.max_vloss, rpe: m.avg_rpe || sessionRpe,
      climb_note: rec.climb_note || "",
      sets_data: rec.sets_data
    });
  });

  const payload = {
    date: dayDate,
    mode: `${meso.name} · W${wk.week_num}(${wk.ab}) · ${day.day}`,
    week: wk.ab, week_num: wk.week_num,
    readiness: getReadinessState(),
    auto: { ...APP.auto },
    planned_count: day.items.length,
    completed_count: checkedCount,
    adherence_pct: Math.round((checkedCount / Math.max(1, day.items.length)) * 100),
    session_rpe: sessionRpe,
    duration_min: durationMin,
    srpe_load: srpeLoad,
    whoop_strain: whoopStrain,
    terrain: hasClimb ? terrain : null,
    rts_central: Math.round(rtsCentral * 10) / 10,
    rts_peripheral: Math.round(rtsPeripheral * 10) / 10,
    tonnage_kg: tonnage,
    cns_load: Math.round(rtsCentral * 10),
    grip_stress: Math.round(gripStress),
    bone_contacts: boneContacts,
    z2_min: z2Min, hi_min: hiMin,
    muscles, vbt_records: vbtRecords, entries, note
  };

  payload.log_id = "log_" + Date.now();
  payload.saved_at = localStamp();
  let saved = payload;
  let syncedNow = false;
  if (isStandalone()) {
    APP.logs.unshift(saved);
    StandaloneStore.write("logs", APP.logs);
    SyncEngine.updateStatusBadge();
    closeSettleModal();
    renderLogs();
    toast(`✅ 已离线结算 ${day.day}！Foster ${srpeLoad} sRPE（已存本机）`);
    return;
  }
  try {
    saved = await apiFetch("/api/logs", { method: "POST", body: JSON.stringify(payload) });
    APP.online = true;
    syncedNow = true;
  } catch {
    APP.online = false;
    SyncEngine.queueLog(payload);
  }
  APP.logs.unshift(saved);
  SyncEngine.updateStatusBadge();
  closeSettleModal();
  renderLogs();
  toast(syncedNow
    ? `✅ 已结算 ${day.day} 并写入硬盘！Foster ${srpeLoad} sRPE`
    : `📦 离线已暂存 ${day.day} (${srpeLoad} sRPE)，回 Wi-Fi 后自动同步！`);
}

/* =========================================================
   TAB 2: MESOCYCLE & 7-DAY BLUEPRINT PLANNER (WITH 6-AXIS LONGITUDINAL GUARD)
   ========================================================= */
function buildClimbGradeOptionsHtml(selectedFont) {
  const cur = String(selectedFont || "f6c").toLowerCase();
  return CLIMB_GRADES.map(g => `<option value="${g.font}" ${g.font === cur ? "selected" : ""}>${g.font} (${g.v})</option>`).join("");
}

function renderPlannerPr() {
  const grid = document.getElementById("plannerPrGrid");
  if (!grid) return;
  const p = APP.profile || {};
  const cg = ClimbGradeEngine.get(p);
  const climbCard = `
    <div class="planner-pr-box" style="border-color:rgba(168,85,247,0.6); background:rgba(168,85,247,0.08);">
      <label><span>🧗 ${t("当前攀岩等级", "Climbing Grade")}</span><span style="color:#d8b4fe;font-family:var(--mono);">${cg.cur.v} → ${cg.project.font}</span></label>
      <select onchange="onClimbGradeChange(this.value)" style="width:100%; background:var(--bg); border:1px solid rgba(168,85,247,0.6); border-radius:6px; padding:5px 8px; font-family:var(--mono); font-size:13.5px; font-weight:800; color:#e9d5ff; outline:none;">
        ${buildClimbGradeOptionsHtml(cg.cur.font)}
      </select>
    </div>
  `;
  grid.innerHTML = climbCard + PR_FIELDS.map(f => `
    <div class="planner-pr-box">
      <label><span>${isEn() ? f.label_en : f.label.replace(/\s*\(.*?\)/, "")}</span><span style="color:var(--cyan);font-family:var(--mono);">${isEn() ? f.unit_en : f.unit}</span></label>
      <input type="number" step="${f.step}" value="${p[f.key] ?? ""}"
        oninput="updateProfileField('${f.key}', Number(this.value))" />
    </div>
  `).join("");
  updatePlannerPrSummary();
}

function updatePlannerPrSummary() {
  const sumEl = document.getElementById("plannerPrSummary");
  const p = APP.profile || {};
  if (!sumEl || !p.bw) return;
  const maxHang = Math.round(p.bw * ((p.max_hang_20mm_pct_bw || 135) / 100));
  const cg = ClimbGradeEngine.get(p);
  sumEl.innerHTML = isEn()
    ? `🎯 Live Targets: Squat 87.5% <strong>${roundTo((p.squat_1rm || 160) * 0.875, 2.5)}kg</strong> · DL 87% <strong>${roundTo((p.deadlift_1rm || 195) * 0.87, 2.5)}kg</strong> · Bench 80% <strong>${roundTo((p.bench_1rm || 120) * 0.80, 2.5)}kg</strong> · 40% Hang <strong>~${Math.round(maxHang * 0.4)}kg</strong><br/>🧗 <strong style="color:#d8b4fe;">${cg.cur.font}(${cg.cur.v}) [${cg.tierLabelEn}] → Project ${cg.project.font}(${cg.project.v})</strong> · ${cg.diagEn}`
    : `🎯 实时工作重量速览：深蹲87.5% <strong>${roundTo((p.squat_1rm || 160) * 0.875, 2.5)}kg</strong> · 硬拉87% <strong>${roundTo((p.deadlift_1rm || 195) * 0.87, 2.5)}kg</strong> · 卧推80% <strong>${roundTo((p.bench_1rm || 120) * 0.80, 2.5)}kg</strong> · OHP82.5% <strong>${roundTo((p.ohp_1rm || 57.5) * 0.825, 2.5)}kg</strong> · 40%踩地悬垂 <strong>约${Math.round(maxHang * 0.4)}kg</strong><br/>🧗 <strong style="color:#d8b4fe;">当前 ${cg.cur.font}(${cg.cur.v}) [${cg.tierLabelZh}] → 攻坚 ${cg.project.font}(${cg.project.v})</strong> · ${cg.diagZh}`;
}

async function onClimbGradeChange(newGrade) {
  APP.profile.climb_grade = newGrade;
  const cg = ClimbGradeEngine.get(APP.profile);
  if (APP.mesocycle && Array.isArray(APP.mesocycle.weeks)) {
    APP.mesocycle = MesoEngine.synthesize(APP.mesocycle);
    await persistMesocycle();
  }
  applyStaticI18n();
  renderPlanner();
  renderSchedule();
  renderProfile();
  renderLibrary();
  if (document.getElementById("tab-recovery").style.display !== "none") renderRecoveryDashboard();
  if (document.getElementById("tab-analytics").style.display !== "none") renderAnalytics();
  saveProfile(true);
  toast(t(
    `🧗 攀岩等级已更新为 ${cg.cur.font}(${cg.cur.v}) → 攻坚目标 ${cg.project.font}，挂板边条(${cg.cur.hangEdgeMm}mm)、容量局、滑轮恢复曲线已全面联动！`,
    `🧗 Grade set to ${cg.cur.font}(${cg.cur.v}) → Project ${cg.project.font}. Hangboard (${cg.cur.hangEdgeMm}mm), volume & pulley recovery updated!`
  ));
}

function togglePlannerPrCollapse() {
  const body = document.getElementById("plannerPrBody");
  const btn = document.getElementById("btnTogglePr");
  if (!body || !btn) return;
  const hidden = body.style.display === "none";
  body.style.display = hidden ? "block" : "none";
  btn.textContent = hidden ? "折叠" : "展开修改 PR";
}

function renderPlanner() {
  const d = APP.draftMeso;
  if (!d) return;
  if (!d.blueprint || d.blueprint.length !== 7) d.blueprint = cloneBlueprint("hybrid_gold");

  // Step 1: Sync PR block inside Planner
  renderPlannerPr();

  document.getElementById("mName").value = d.name || "";
  document.getElementById("mStart").value = d.start_date || getNextMonday();
  document.getElementById("mEnd").value = d.end_date || addDays(getNextMonday(), 41);
  document.getElementById("mBudget").value = String(d.budget_cap || 38);
  document.getElementById("mDeload").value = String(d.include_deload !== false);

  const b = MesoEngine.computeBudget(d.priorities);
  const cap = Number(d.budget_cap || 38);
  const bar = document.getElementById("budgetBarFill");
  bar.style.width = Math.min(100, Math.round((b.raw / cap) * 100)) + "%";
  let advice = "";
  if (b.raw <= cap * 0.85) { bar.style.background = "linear-gradient(90deg, #10b981, #38bdf8)"; advice = "🟢 恢复预算充裕：中枢神经与肌腱恢复余量极佳。"; }
  else if (b.raw <= cap) { bar.style.background = "linear-gradient(90deg, #38bdf8, #f59e0b)"; advice = "🟡 黄金高产区间：主次分明，卡在恢复槽位甜点区内。"; }
  else { bar.style.background = "linear-gradient(90deg, #f59e0b, #ef4444)"; advice = `🔴 超出预算 (+${b.raw - cap} 分)！建议点右上角「⚖️ 锁定主项自动配平预算」或在步骤 4 一键优化。`; }
  document.getElementById("budgetText").textContent = isEn() ? `${b.raw} / ${cap} pts (Weighted ${b.weighted})` : `${b.raw} / ${cap} 分 (加权系数 ${b.weighted})`;
  document.getElementById("budgetAdvice").textContent = advice;

  // Step 2: Render 1-10 Sliders
  document.getElementById("slidersGrid").innerHTML = DOMAIN_META.map(dm => {
    const val = Number(d.priorities[dm.key] || 1);
    const tag = MesoEngine.levelTag(val);
    return `
      <div class="slider-card ${val >= 8 ? "high-prio" : ""}">
        <div class="slider-top">
          <div><strong style="font-size:13.5px;">${isEn() ? DOMAIN_EN_META[dm.key].name : dm.name}</strong><span class="badge" style="margin-left:6px; color:${tag.color}; border-color:${tag.color}66;">${tag.text}</span></div>
          <div class="slider-score" style="color:${dm.color};">${val} / 10</div>
        </div>
        <input type="range" min="1" max="10" step="1" value="${val}" style="width:100%; accent-color:${dm.color}; cursor:pointer;" oninput="setDraftPriority('${dm.key}', Number(this.value))" />
        <div class="slider-desc">${isEn() ? (val <= 3 ? DOMAIN_EN_META[dm.key].mv : (val >= 8 ? DOMAIN_EN_META[dm.key].peak : `Balanced progression (${val}/10)`)) : (val <= 3 ? dm.mvDesc : (val >= 8 ? dm.peakDesc : `均衡发展档位 (${val}/10)：稳步积累有效刺激`))}</div>
      </div>
    `;
  }).join("");

  // Step 3: Render Blueprint Presets + Blank Slate Builder
  document.getElementById("blueprintPresetPills").innerHTML = Object.entries(BLUEPRINT_PRESETS).map(([k, v]) =>
    `<button class="pill" onclick="applyBlueprintPreset('${k}')">${isEn() ? (BP_PRESET_EN[k] || v.name) : v.name}</button>`
  ).join("") + `<button class="pill" style="border-color:rgba(239,68,68,0.45); color:#fca5a5;" onclick="clearAllBlueprintDays()">${t("🧹 清空整周从零搭","🧹 Clear All 7 Days")}</button>`;

  // Run TRUE 6-Axis Longitudinal Audit with Per-Day / Per-Exercise Root-Cause Traceability!
  const audit = auditFullBlueprint(d);
  APP.lastBlueprintAudit = audit;

  // Render 7-Day 2-Level Macro-Frame -> Micro-Submodule Cards!
  d.blueprint = normalizeBlueprint(d.blueprint);
  if (!Array.isArray(APP.activeDayCat) || APP.activeDayCat.length !== 7) {
    APP.activeDayCat = [null, null, null, null, null, null, null];
  }
  document.getElementById("blueprintGrid").innerHTML = d.blueprint.map((slot, idx) => {
    const mods = slot.modules;
    const ds = audit.daySummaries[idx];
    const sum = ds.sum;
    const isStrengthOrTendon = sum.hasStrength || sum.hasTendon;
    const openCat = APP.activeDayCat[idx];

    // Summary of currently filled modules on this day
    const chipsHtml = mods.length
      ? mods.map((mk, mIdx) => {
          const mObj = TRAINING_MODULES[mk];
          if (!mObj) return "";
          return `<span class="mod-chip cat-${mObj.cat}" title="${mObj.label}">${modShort(mk)}<button type="button" class="mod-chip-x" title="移除此小类" onclick="removeBlueprintModule(${idx}, ${mIdx})">×</button></span>`;
        }).join("")
      : `<span class="mod-empty-hint">${t("🛌 被动休息日 (点下方大框架开始填充小类)","🛌 Passive Rest Day (pick a category below to add blocks)")}</span>`;

    // LEVEL 1: 5 Macro Framework Buttons with live item counts
    const frameBtnsHtml = MODULE_CATEGORIES.map(cat => {
      const cnt = mods.filter(mk => TRAINING_MODULES[mk]?.cat === cat.key).length;
      const isOpen = openCat === cat.key;
      return `<button type="button" class="frame-btn cat-${cat.key} ${cnt > 0 ? "has-items" : ""} ${isOpen ? "open" : ""}" onclick="toggleDayFrame(${idx}, '${cat.key}')">${isEn() ? cat.short_en : cat.short}${cnt > 0 ? `<span class="fcnt">${cnt}</span>` : ""}</button>`;
    }).join("");

    // LEVEL 2: Sub-Module Selection Tray for the currently active Macro Framework
    let subTrayHtml = "";
    if (openCat) {
      const catObj = MODULE_CATEGORIES.find(c => c.key === openCat);
      const subEntries = Object.entries(TRAINING_MODULES).filter(([mk, mv]) => mv.cat === openCat);
      const prevMods = d.blueprint[(idx + 6) % 7].modules || [];
      const nextMods = d.blueprint[(idx + 1) % 7].modules || [];
      const adjMods = [...prevMods, ...nextMods];
      const adjHasPullStr = adjMods.some(m => ["upper_pull", "upper_ab", "full_body"].includes(m));
      const adjHasPushStr = adjMods.some(m => ["upper_push", "upper_ab", "full_body"].includes(m));
      const adjHasLower   = adjMods.some(m => ["lower_ab", "lower_squat", "lower_hinge", "full_body"].includes(m));
      const adjHasClimb   = adjMods.some(m => ["climb_peak", "climb_tech", "hang_max"].includes(m));
      const adjHasPeakCl  = adjMods.some(m => ["climb_peak", "hang_max"].includes(m));

      const subBtnsHtml = subEntries.map(([mk, mv]) => {
        const isSel = mods.includes(mk);
        let warnReason = "";
        if (!isSel) {
          if (openCat === "cardio" && ((mv.hiit && sum.hasZ2) || (mv.z2 && sum.hasHiit))) warnReason = "与当日已有心肺区冲突(Z2不可同日叠Z4/5)";
          else if ((mk === "climb_peak" || mk === "hang_max") && (adjHasPullStr || adjHasPeakCl)) warnReason = "邻日已有拉背或巅峰攀岩，背部/滑轮未满48h";
          else if (mk === "climb_tech" && adjHasPullStr) warnReason = "邻日有背部拉力训练，背部/前臂未满48h";
          else if (["upper_pull", "upper_ab", "full_body"].includes(mk) && (adjHasClimb || adjHasPullStr)) warnReason = "邻日已有拉背或攀岩，背部/握力48h冲突";
          else if (["upper_push", "upper_ab", "full_body"].includes(mk) && adjHasPushStr) warnReason = "邻日已有上肢推，胸肩未满48h";
          else if (["lower_ab", "lower_squat", "lower_hinge", "full_body"].includes(mk) && adjHasLower) warnReason = "邻日已有下肢力量，下肢/脊柱未满48h";
        }
        return `<button type="button" class="submod-btn cat-${openCat} ${isSel ? "selected" : ""} ${warnReason ? "conflict-hint" : ""}" title="${mv.label}${warnReason ? " (⚠️ " + warnReason + ")" : ""}" onclick="toggleBlueprintModule(${idx}, '${mk}')"><span>${isSel ? "✓" : "＋"}</span><span>${modShort(mk).replace(/^[^\s]+\s/, "")}</span><span class="submod-dur">${mv.dur}m${warnReason ? "⚠️" : ""}</span></button>`;
      }).join("");
      subTrayHtml = `
        <div class="submod-tray">
          <div class="submod-tray-head">
            <span>${isEn() ? `② Toggle "${catObj ? catObj.short_en : openCat}" sub-modules:` : `② 填选「${catObj ? catObj.short : openCat}」小类（点选勾选/取消）：`}</span>
            <button type="button" class="btn btn-sm" style="padding:1px 6px; font-size:10px;" onclick="toggleDayFrame(${idx}, '${openCat}')">${t("收起","Hide")}</button>
          </div>
          <div class="submod-grid">${subBtnsHtml}</div>
        </div>
      `;
    }

    const recChips = RECOVERY_MODALITIES.map(rm => {
      const on = (slot.recovery || []).includes(rm.id);
      const conflict = on && rm.cold && isStrengthOrTendon;
      const cls = conflict ? "on-conflict" : (on ? (rm.cold ? "on-cold" : "on") : "");
      return `<span class="rec-chip ${cls}" title="${isEn() ? (rm.desc_en || rm.desc) : rm.desc}" onclick="toggleBlueprintRec(${idx}, '${rm.id}')">${recLabel(rm.id)}</span>`;
    }).join("");

    const lvl = audit.dayLevel[idx];
    const cardCls = lvl === 2 ? "has-error" : (lvl === 1 ? "has-warn" : "");
    const topStr = ds.topItems.filter(x => x.cs >= 0.6).slice(0, 2).map(x => { const nm = exName(APP.exMap[x.id]) || x.name; return `${nm.replace(/\s*\(.*?\)/g, "").slice(0, isEn() ? 16 : 7)}(${x.cs})`; }).join(" · ");
    const rtsHot = ds.avgC >= 6.5;
    const notesHtml = audit.dayNotes[idx].length
      ? `<div class="bp-day-alert ${lvl === 2 ? "err" : "warn"}">${lvl === 2 ? "🛑" : "⚠️"} ${audit.dayNotes[idx].join(" · ")}</div>`
      : "";

    return `
      <div class="bp-day-card ${cardCls}">
        <div class="bp-day-head">
          <div style="display:flex; align-items:center; gap:6px;">
            <strong style="font-size:14px;">${wkName(idx)}</strong>
            <span class="badge" style="color:${lvl === 2 ? "#fca5a5" : (sum.isRest ? "#6ee7b7" : "var(--cyan)")};">${lvl === 2 ? t("冲突","CONFLICT") : sum.tag}</span>
          </div>
          ${mods.length ? `<button type="button" class="btn btn-sm" style="padding:2px 6px; font-size:10px; color:var(--muted);" onclick="clearBlueprintDay(${idx})">${t("清空","Clear")}</button>` : ""}
        </div>

        <div class="mod-chip-list">${chipsHtml}</div>

        <div class="frame-picker-wrap">
          <div style="font-size:10.5px; color:var(--muted);">${t("① 先选大框架（点击展开填小类，支持多框架叠加）：","① Pick Macro Category (click to stack sub-modules):")}</div>
          <div class="frame-bar">${frameBtnsHtml}</div>
          ${subTrayHtml}
        </div>

        <div class="bp-rts-meta ${rtsHot ? "hot" : ""}">
          <span>${t("RTS中枢:","RTS CS:")} <strong>${ds.avgC}</strong> · ~${sum.estDur}m</span>
          <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${topStr || t("轻载/恢复","Light / Recovery")}</span>
        </div>
        ${(() => {
          const pre = audit.avgPreSession[idx];
          const fmt = (k, lbl) => {
            const v = Math.round(pre[k]);
            const cls = v < 70 ? "err" : (v < 80 ? "warn" : "ok");
            return `<span class="${cls}">${lbl}${v}%${v < 70 ? "!" : ""}</span>`;
          };
          return `<div class="rec-mini-bar" title="${t("基于恢复曲线计算的本日开练前准备度","Pre-session readiness from 168h recovery curves")}"><span>${t("战前:","Pre:")}</span>${fmt("cns","CNS")}${fmt("back",t("背","Back"))}${fmt("pulley",t("滑轮","Pulley"))}${fmt("lower",t("腿","Legs"))}${fmt("push",t("推","Push"))}</div>`;
        })()}

        <div>
          <div style="font-size:10.5px; color:var(--muted); margin-bottom:4px;">${t("当日恢复手段 (可多选)：","Recovery Modalities (multi-select):")}</div>
          <div style="display:flex; flex-wrap:wrap; gap:4px;">${recChips}</div>
        </div>
        ${notesHtml}
      </div>
    `;
  }).join("");

  // Step 4: Live Longitudinal Muscle Volume Audit Strip
  const prRatio = audit.pullVol > 0 ? (audit.pushVol / audit.pullVol).toFixed(2) : "∞";
  const rtsCol = audit.avgRtsC > audit.rtsCap.err ? "#fca5a5" : (audit.avgRtsC > audit.rtsCap.warn ? "#fde68a" : "#6ee7b7");
  document.getElementById("bpStructureSummary").innerHTML =
    isEn() ? `Upper ${audit.upperTotal} / Lower ${audit.lowerTotal} sets · Push:Pull ${prRatio}:1 · <span style="color:${rtsCol}; font-weight:700;">RTS CS ${audit.avgRtsC} / ≤${audit.rtsCap.err}</span> · Est. ${audit.avgSrpe} sRPE` : `上肢 ${audit.upperTotal}组 / 下肢 ${audit.lowerTotal}组 · 推:拉 ${prRatio}:1 · <span style="color:${rtsCol}; font-weight:700;">RTS中枢 ${audit.avgRtsC} / ≤${audit.rtsCap.err}</span> · 预估 ${audit.avgSrpe} sRPE`;

  document.getElementById("bpLiveMuscleGrid").innerHTML = MUSCLE_LANDMARKS.map(ml => {
    const val = audit.avgMuscles[ml.key];
    const st = audit.muscleStatus[ml.key];
    const cls = st === "err_low" || st === "err_high" ? "m-err" : (st === "warn" ? "m-warn" : "m-ok");
    const statusTxt = st === "err_low"
      ? (val === 0 ? t("🔴 0组缺失","🔴 0 Missing") : `🔴 <MV(${ml.mv})`)
      : (st === "err_high" ? t(`🔴 >MRV(${ml.mrv})超限`,`🔴 >MRV(${ml.mrv})`) : (st === "warn" ? t("🟡 近MRV","🟡 Near MRV") : t("🟢 合理","🟢 Optimal")));
    const barPct = Math.min(100, Math.round((val / (ml.mrv * 1.15)) * 100));
    const barCol = (st === "err_low" || st === "err_high") ? "#ef4444" : (st === "warn" ? "#f59e0b" : "#10b981");
    return `
      <div class="bp-m-pill ${cls}">
        <div style="display:flex; justify-content:space-between; font-size:11px; margin-bottom:4px;">
          <strong>${isEn() ? lmLabel(ml) : ml.label.split(" ")[0]}</strong>
          <span style="font-family:var(--mono);">${val}${t("组","s")} · ${statusTxt}</span>
        </div>
        <div class="landmark-track" style="height:6px;">
          <div class="landmark-fill" style="width:${barPct}%; background:${barCol};"></div>
        </div>
        <div style="font-size:9.5px; font-family:var(--mono); color:var(--muted); margin-top:3px;">MV ${ml.mv} · MAV ${ml.mav} · MRV ${ml.mrv}</div>
      </div>
    `;
  }).join("");

  // Optimization Change Log Banner (if user just ran Auto-Optimize)
  const optBox = document.getElementById("optChangeLogBox");
  if (optBox) {
    if (APP.lastOptLog && APP.lastOptLog.length) {
      optBox.innerHTML = `
        <div class="opt-log-box">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong>✨ 本次智能优化执行明细（共 ${APP.lastOptLog.length} 项改动）：</strong>
            <button class="btn btn-sm" style="padding:2px 7px;" onclick="APP.lastOptLog=null; renderPlanner();">收起</button>
          </div>
          ${APP.lastOptLog.map((line, i) => `<div>${i + 1}. ${line}</div>`).join("")}
        </div>
      `;
    } else {
      optBox.innerHTML = "";
    }
  }

  // Render Tiered Longitudinal Audit Report with Root-Cause Details!
  let conflictHtml = "";
  if (audit.errors.length) {
    conflictHtml += `
      <div class="conflict-box conflict-err">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:4px;">
          <strong>🛑 检测到 ${audit.errors.length} 项严重纵向冲突（已标出具体冲突日与耗能动作）</strong>
          <button class="btn btn-sm btn-emerald" onclick="smartAutoFixBlueprint()">🛠️ 一键智能优化排班与配额</button>
        </div>
        ${audit.errors.map(e => `<div><div>${e.msg}</div>${e.detail ? `<div class="conflict-detail">${e.detail}</div>` : ""}</div>`).join("")}
      </div>
    `;
  }
  if (audit.warnings.length) {
    conflictHtml += `
      <div class="conflict-box conflict-warn">
        <strong>⚠️ ${audit.warnings.length} 项结构/配额监控提示（不拦截生成，训练中留意监控即可）：</strong>
        ${audit.warnings.map(w => `<div><div>${w.msg}</div>${w.detail ? `<div class="conflict-detail">${w.detail}</div>` : ""}</div>`).join("")}
      </div>
    `;
  }
  if (!audit.errors.length && !audit.warnings.length) {
    conflictHtml = `
      <div class="conflict-box conflict-ok">
        ✅ <strong>6 维纵向防呆审计全绿通过：</strong>48h 同部位恢复窗口、7 大肌群 MV–MRV 容量区间、上下肢/推拉结构、1–10 配额一致性、周中枢 RTS (${audit.avgRtsC} ≤ ${audit.rtsCap.err}) 与恢复手段窗口全部合理！
      </div>
    `;
  }
  document.getElementById("blueprintConflictBox").innerHTML = conflictHtml;

  renderDisruptionStrip("plannerDisruptionStrip", d.disruptions || [], "draft");
  const preview = MesoEngine.synthesize(d);
  const extTxt = preview.extended_weeks > 0 ? ` (因中断自动顺延 +${preview.extended_weeks} 周)` : "";
  document.getElementById("waveSummaryMeta").textContent = isEn() ? `${preview.start_date} → ${preview.effective_end_date || preview.end_date} · ${preview.weeks.length} Weeks${preview.extended_weeks > 0 ? ` (+${preview.extended_weeks}w ext.)` : ""}` : `${preview.start_date} → ${preview.effective_end_date || preview.end_date} · 共 ${preview.weeks.length} 周${extTxt}`;
  document.getElementById("wavePreviewStrip").innerHTML = preview.weeks.map((w, idx) => {
    const a = auditWeek(w);
    const ds = w.dis_summary || {};
    const wCls = ds.illDays ? "has-dis-illness" : (ds.travelDays ? "has-dis-travel" : (ds.rampDays ? "has-dis-ramp" : (w.is_deload ? "deload" : "")));
    const badgeTxt = ds.illDays ? t(`🤒病休${ds.illDays}d`, `🤒Sick ${ds.illDays}d`) : (ds.travelDays ? t(`✈️旅游${ds.travelDays}d`, `✈️Trip ${ds.travelDays}d`) : (ds.rampDays ? t(`🔄重启${ds.rampDays}d`, `🔄Ramp ${ds.rampDays}d`) : `${Math.round(w.vol_mult * 100)}% ${t("量","Vol")}`));
    const badgeCol = ds.illDays ? "#fca5a5" : (ds.travelDays ? "#7dd3fc" : (ds.rampDays ? "#fde68a" : (w.is_deload ? "#6ee7b7" : "var(--cyan)")));
    return `
      <div class="wave-card ${wCls}" onclick="previewJumpToWeek(${idx})">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <strong style="font-size:13px;">W${w.week_num} · ${t(`${w.ab}周`, `Wk ${w.ab}`)}</strong>
          <span class="badge" style="color:${badgeCol};">${badgeTxt}</span>
        </div>
        <div style="font-size:11px; color:var(--muted); margin:3px 0;">${fmtMD(w.start_date)}–${fmtMD(w.end_date)} · ${phaseLabel(w.phase_name)}</div>
        <div style="font-family:var(--mono); font-size:11px; color:var(--text);">
          ${t("RTS 中枢:","RTS CS:")}<strong>${a.rtsCentral}</strong> · ${t("外周:","PS:")}<strong>${a.rtsPeripheral}</strong>
        </div>
        <div style="font-family:var(--mono); font-size:10.5px; color:var(--muted); margin-top:2px;">
          sRPE:${a.estSrpe} · ${isEn() ? `Chest ${a.muscles.chest} / Back ${a.muscles.back} / Legs ${Math.round(a.muscles.quads + a.muscles.post)}` : `胸${a.muscles.chest}/背${a.muscles.back}/腿${Math.round(a.muscles.quads + a.muscles.post)}`}
        </div>
      </div>
    `;
  }).join("");

  // Draw live Step-4 mini 168h recovery curve preview!
  setTimeout(() => drawRecoveryCurveCanvas("chartPlannerRecovery", audit.recoveryA, { compact: true }), 15);
  const noteEl = document.getElementById("plannerRecoveryNote");
  if (noteEl && audit.recoveryA) {
    const r = audit.recoveryA;
    const lowCol = r.collisions.filter(c => c.severity === 2);
    noteEl.innerHTML = lowCol.length
      ? `<span style="color:#fca5a5;">🛑 ${isEn() ? `${lowCol.length} trough collision(s): ${lowCol.map(c => `${wkName(c.dayIdx)}·${tissueShort(RECOVERY_TISSUES.find(x=>x.key===c.tissueKey)||{key:c.tissueKey})}(${c.preVal}%)`).join(", ")}` : `曲线检测到 ${lowCol.length} 处低谷碰撞：${lowCol.map(c => `${WEEKDAY_NAMES[c.dayIdx]}·${c.label.slice(2,6)}(${c.preVal}%)`).join("、")}`}</span>`
      : `<span style="color:#6ee7b7;">✅ ${isEn() ? `All 6 tissues healthy all week · Modalities avg boost +${r.totalBoostPct}% · Peak supercomp ${Math.max(...Object.values(r.summary).map(x => x.maxAll))}%` : `6大组织战前曲线全周健康 · 恢复手段平均加速 +${r.totalBoostPct}% · 超量恢复最高峰 ${Math.max(...Object.values(r.summary).map(x => x.maxAll))}%`}</span>`;
  }
}

// TRUE CLOSED-LOOP COMPOSABLE OPTIMIZER:
// 1) Fixes cold conflicts & same-day Z2+Z4/5 conflicts on user's custom layout FIRST
// 2) Scores surgically repaired layout vs all 4 preset blueprints
// 3) Trims non-primary priorities in closed loop if RTS / budget still exceeds cap, logging every change!
function smartAutoFixBlueprint() {
  const d = APP.draftMeso;
  d.blueprint = normalizeBlueprint(d.blueprint);
  const beforeAudit = auditFullBlueprint(d);
  const changes = [];

  if (beforeAudit.errors.length === 0) {
    APP.lastOptLog = ["当前排班与配额已 0 严重冲突，无需修改！"];
    renderPlanner();
    return toast("✅ 当前排班已无严重冲突！");
  }

  const surgicalRepair = (bp) => {
    const fixedCold = [];
    const fixedCardio = [];
    bp.forEach((slot, i) => {
      const sum = summarizeDayModules(slot.modules);
      if ((sum.hasStrength || sum.hasTendon) && (slot.recovery || []).some(r => r === "cryo" || r === "ice_bath")) {
        slot.recovery = (slot.recovery || []).filter(r => r !== "cryo" && r !== "ice_bath");
        if (!slot.recovery.includes("sauna")) slot.recovery.push("sauna");
        fixedCold.push(WEEKDAY_NAMES[i]);
      }
      // Split same-day Z2 + Z4/Z5 automatically
      const z2Mods = slot.modules.filter(m => TRAINING_MODULES[m]?.z2);
      const hiitMods = slot.modules.filter(m => TRAINING_MODULES[m]?.hiit);
      if (z2Mods.length && hiitMods.length) {
        slot.modules = slot.modules.filter(m => !TRAINING_MODULES[m]?.z2);
        fixedCardio.push(WEEKDAY_NAMES[i]);
      }
    });
    return { fixedCold, fixedCardio };
  };

  const candidates = [
    { key: "current", name: "保留当前自定义排班(定点修复)", bp: JSON.parse(JSON.stringify(d.blueprint)) },
    ...Object.entries(BLUEPRINT_PRESETS).map(([k, v]) => ({ key: k, name: v.name, bp: cloneBlueprint(k) }))
  ];
  candidates.forEach(c => { c.rep = surgicalRepair(c.bp); });

  const scoreCandidate = (cand, prios) => {
    const aud = auditFullBlueprint({ ...d, priorities: prios, blueprint: cand.bp });
    return {
      aud,
      score: aud.errors.length * 1000 + aud.warnings.length * 15 + Math.max(0, aud.avgRtsC - aud.rtsCap.err) * 40 + (cand.key === "current" ? 0 : 4)
    };
  };

  let best = null;
  candidates.forEach(c => {
    const res = scoreCandidate(c, d.priorities);
    if (!best || res.score < best.score) best = { cand: c, ...res };
  });

  if (best.cand.key !== "current") {
    d.blueprint = best.cand.bp;
    changes.push(`排班模板自动切换为「${best.cand.name}」，消除背靠背 / 部位缺失 / 结构冲突`);
  } else {
    d.blueprint = best.cand.bp;
    if (best.cand.rep.fixedCold.length) changes.push(`清理了 ${best.cand.rep.fixedCold.join("、")} 的力量/肌腱日冰浴/Cryo冲突，替换为远红外桑拿`);
    if (best.cand.rep.fixedCardio.length) changes.push(`拆除了 ${best.cand.rep.fixedCardio.join("、")} 同日叠加的 Zone 2 与 Zone 4/5 冲突`);
  }

  let curAudit = auditFullBlueprint(d);
  let guard = 0;
  const trimmedDomains = {};
  const maxPrioVal = Math.max(...Object.values(d.priorities));
  const primaryKeys = new Set(Object.keys(d.priorities).filter(k => d.priorities[k] === maxPrioVal));

  while (curAudit.errors.length > 0 && guard++ < 25) {
    const hasRtsErr = curAudit.avgRtsC > curAudit.rtsCap.err;
    const hasPeakClimbGap = Number(d.priorities.climbing) >= 6 && d.blueprint.every(s => !s.modules.some(m => TRAINING_MODULES[m]?.climbPeak));
    const hasClimbGap = Number(d.priorities.climbing) >= 2 && d.blueprint.every(s => !s.modules.some(m => TRAINING_MODULES[m]?.climb));

    if (hasPeakClimbGap || hasClimbGap) {
      if (!d.blueprint[5].modules.includes("climb_peak")) d.blueprint[5].modules.push("climb_peak");
      changes.push("周六补齐「🏔️ 巅峰抱石」模块以承接攀岩配额");
      curAudit = auditFullBlueprint(d);
      continue;
    }

    if (hasRtsErr || MesoEngine.computeBudget(d.priorities).raw > Number(d.budget_cap || 38)) {
      const nonPrim = DOMAIN_META.filter(dm => !primaryKeys.has(dm.key) && d.priorities[dm.key] > 2)
        .sort((a, b) => (d.priorities[b.key] * b.cnsWeight) - (d.priorities[a.key] * a.cnsWeight));
      const fallbackPool = DOMAIN_META.filter(dm => d.priorities[dm.key] > 1)
        .sort((a, b) => (d.priorities[b.key] * b.cnsWeight) - (d.priorities[a.key] * a.cnsWeight));
      const target = nonPrim[0] || fallbackPool[0];
      if (!target) break;
      d.priorities[target.key]--;
      trimmedDomains[target.key] = (trimmedDomains[target.key] || 0) + 1;
      curAudit = auditFullBlueprint(d);
    } else {
      const isGold = JSON.stringify(d.blueprint.map(s => s.modules)) === JSON.stringify(BLUEPRINT_PRESETS.hybrid_gold.days.map(s => s.modules));
      const altKey = isGold ? "busy_4day" : "hybrid_gold";
      const altAud = auditFullBlueprint({ ...d, blueprint: cloneBlueprint(altKey) });
      if (altAud.errors.length < curAudit.errors.length) {
        d.blueprint = cloneBlueprint(altKey);
        changes.push(`进一步切换为「${BLUEPRINT_PRESETS[altKey].name}」平衡全周负荷`);
        curAudit = altAud;
      } else {
        break;
      }
    }
  }

  Object.entries(trimmedDomains).forEach(([k, delta]) => {
    const dm = DOMAIN_META.find(x => x.key === k);
    changes.push(`锁定核心主项的同时，将「${dm ? dm.name.replace(/^[^\s]+\s/, "") : k}」配额微调 -${delta}（现为 ${d.priorities[k]}/10），降低周中枢 RTS 压力`);
  });

  if (beforeAudit.avgRtsC !== curAudit.avgRtsC) {
    changes.push(`周 RTS 中枢应力已从 ${beforeAudit.avgRtsC} 优化至 ${curAudit.avgRtsC}（安全线 ≤ ${curAudit.rtsCap.err}）`);
  }

  APP.lastOptLog = changes;
  renderPlanner();
  if (curAudit.errors.length === 0) {
    toast(`✅ 智能优化成功！已彻底消除 ${beforeAudit.errors.length} 项严重冲突`);
  } else {
    toast(`⚠️ 已尽量优化，仍余 ${curAudit.errors.length} 项冲突，请查看步骤 4 溯源提示`);
  }
}

function toggleDayFrame(dayIdx, catKey) {
  if (!Array.isArray(APP.activeDayCat) || APP.activeDayCat.length !== 7) {
    APP.activeDayCat = [null, null, null, null, null, null, null];
  }
  APP.activeDayCat[dayIdx] = APP.activeDayCat[dayIdx] === catKey ? null : catKey;
  renderPlanner();
}

function toggleBlueprintModule(dayIdx, modKey) {
  if (!modKey || !TRAINING_MODULES[modKey]) return;
  APP.lastOptLog = null;
  const mods = getSlotModules(APP.draftMeso.blueprint[dayIdx]);
  const pos = mods.indexOf(modKey);
  if (pos >= 0) {
    mods.splice(pos, 1);
    APP.draftMeso.blueprint[dayIdx].modules = mods;
  } else {
    if (modKey === "nsdr_rest") {
      APP.draftMeso.blueprint[dayIdx].modules = ["nsdr_rest"];
    } else {
      const next = mods.filter(m => m !== "nsdr_rest");
      next.push(modKey);
      APP.draftMeso.blueprint[dayIdx].modules = next;
    }
  }
  renderPlanner();
}

function removeBlueprintModule(dayIdx, modIdx) {
  APP.lastOptLog = null;
  const mods = getSlotModules(APP.draftMeso.blueprint[dayIdx]);
  mods.splice(modIdx, 1);
  APP.draftMeso.blueprint[dayIdx].modules = mods;
  renderPlanner();
}

function clearBlueprintDay(dayIdx) {
  APP.lastOptLog = null;
  APP.draftMeso.blueprint[dayIdx].modules = [];
  APP.activeDayCat[dayIdx] = "strength";
  renderPlanner();
}

function clearAllBlueprintDays() {
  APP.lastOptLog = null;
  APP.draftMeso.blueprint = WEEKDAY_NAMES.map(() => ({ modules: [], recovery: [] }));
  APP.activeDayCat = ["strength", null, null, null, null, null, null];
  renderPlanner();
  toast("🧹 已清空整周，请从周一按「先选大框架 → 再填小类」自由搭建");
}

function toggleBlueprintRec(dayIdx, recId) {
  APP.lastOptLog = null;
  const arr = APP.draftMeso.blueprint[dayIdx].recovery || [];
  const pos = arr.indexOf(recId);
  if (pos >= 0) arr.splice(pos, 1); else arr.push(recId);
  APP.draftMeso.blueprint[dayIdx].recovery = arr;
  renderPlanner();
}
function suggestWeek() {
  if(studioStart.tier!=="premium")return;
  const picker=document.getElementById('autoPlanForm');
  const days=Array.from(picker.querySelectorAll('input:checked'),input=>Number(input.value));
  if(!days.length)return toast(t('至少选一天','Choose at least one day'));
  const goal=picker.querySelector('select').value;
  const rotation={
    vbt_focus:['full_body','upper_ab','lower_ab','mobility_flow'],
    climb_focus:['climb_tech','lower_ab','climb_tech','mobility_flow'],
    cardio_focus:['cardio_z2_bike','mobility_flow','cardio_z2_run','full_body']
  }[goal];
  const preset=FOCUS_PRESETS[goal];
  APP.draftMeso.priorities={...preset.priorities};
  APP.draftMeso.name=preset.name;
  APP.draftMeso.blueprint=Array.from({length:7},(_,i)=>{
    const index=days.indexOf(i);
    return {modules:index<0?[]:[rotation[index%rotation.length]],recovery:[]};
  });
  APP.lastOptLog=null;
  renderPlanner();
  document.getElementById('autoPlanPreview').textContent=APP.draftMeso.blueprint.map((slot,i)=>wkName(i)+' '+(slot.modules.length?modShort(slot.modules[0]):t('休息','Rest'))).join(' · ');
}
function applyBlueprintPreset(key) {
  APP.lastOptLog = null;
  APP.draftMeso.blueprint = cloneBlueprint(key);
  renderPlanner();
  toast(`🗓️ 已载入推荐排班：${BLUEPRINT_PRESETS[key].name}`);
}

function onPlannerMetaChange() {
  APP.draftMeso.name = document.getElementById("mName").value.trim() || "自定义混合周期";
  APP.draftMeso.start_date = document.getElementById("mStart").value;
  APP.draftMeso.end_date = document.getElementById("mEnd").value;
  APP.draftMeso.budget_cap = Number(document.getElementById("mBudget").value) || 38;
  APP.draftMeso.include_deload = document.getElementById("mDeload").value === "true";
  renderPlanner();
}
function setDraftPriority(key, val) { APP.lastOptLog = null; APP.draftMeso.priorities[key] = Math.max(1, Math.min(10, val)); renderPlanner(); }
function applyFocusPreset(presetKey) {
  const pre = FOCUS_PRESETS[presetKey];
  if (!pre) return;
  APP.draftMeso.name = pre.name;
  APP.draftMeso.priorities = { ...pre.priorities };
  renderPlanner();
  toast(`已载入重心模板：${pre.name}`);
}
function autoBalanceBudget() {
  const pr = APP.draftMeso.priorities, cap = Number(APP.draftMeso.budget_cap || 38);
  const maxVal = Math.max(...Object.values(pr));
  const locked = new Set(Object.keys(pr).filter(k => pr[k] >= 8 || pr[k] === maxVal));
  let total = Object.values(pr).reduce((a, b) => a + b, 0), guard = 0;
  while (total > cap && guard++ < 100) {
    const candidates = Object.keys(pr).filter(k => !locked.has(k) && pr[k] > 1);
    const pool = candidates.length ? candidates : Object.keys(pr).filter(k => pr[k] > 1);
    if (!pool.length) break;
    pool.sort((a, b) => pr[b] - pr[a]);
    pr[pool[0]]--;
    total = Object.values(pr).reduce((a, b) => a + b, 0);
  }
  renderPlanner();
  toast(`⚖️ 已锁定主项并配平至 ${total}/${cap} 分（所有项目 ≥1 维持底线）`);
}

function closeGuardModal() { document.getElementById("guardModalBackdrop").classList.remove("open"); }

async function applyAndSaveMesocycle() {
  const audit = auditFullBlueprint(APP.draftMeso);
  if (audit.errors.length > 0) {
    document.getElementById("guardModalBody").innerHTML =
      `<div style="color:var(--muted);">发现 <strong style="color:#fca5a5;">${audit.errors.length} 项严重纵向冲突</strong>，已定位具体原因：</div>` +
      audit.errors.map(e => `<div class="bp-day-alert err"><div>${e.msg}</div>${e.detail ? `<div style="margin-top:3px; opacity:0.88; font-family:var(--mono); font-size:10.5px;">${e.detail}</div>` : ""}</div>`).join("");
    document.getElementById("guardModalBackdrop").classList.add("open");
    return;
  }
  await forceApplyMesocycle();
}

async function forceApplyMesocycle() {
  closeGuardModal();
  APP.draftMeso.meso_id = "meso_" + Date.now();
  APP.mesocycle = MesoEngine.synthesize(APP.draftMeso);
  APP.activeWeekIdx = 0;
  await persistMesocycle();
  renderAll();
  switchTab("schedule");
  toast(`🚀 已生成 ${APP.mesocycle.weeks.length} 周自适应课表并激活！`);
}
function previewJumpToWeek(idx) { applyAndSaveMesocycle().then(() => selectActiveWeek(idx)); }

/* =========================================================
   TRAVEL / ILLNESS DISRUPTION UI CONTROLLER (MODAL + STRIP + LIVE RE-RAMP)
   ========================================================= */
function renderDisruptionStrip(containerId, list, targetScope) {
  const el = document.getElementById(containerId);
  if (!el) return;
  const items = (list || []).map(d => DisruptionEngine.normalize(d)).filter(Boolean);
  if (!items.length) {
    if (containerId === "scheduleDisruptionStrip") { el.innerHTML = ""; return; }
    el.innerHTML = `<div style="font-size:11.5px; color:var(--muted);">${t("当前周期暂无旅游或生病中断事件。如计划出差/旅游或突发感冒，点右上角按钮录入，系统会自动推荐期间微课表并动态重排后续周。","No travel or illness disruptions scheduled. Add one above to generate minimal-dose sessions and automatic post-break re-ramp weeks.")}</div>`;
    return;
  }
  const chips = items.map(dis => {
    const an = DisruptionEngine.analyze(dis);
    const icon = dis.type === "travel" ? "✈️" : "🤒";
    const modeLbl = dis.mode === "stop" ? "停练" : (dis.type === "travel" ? `少练·${(TRAVEL_EQUIP_LABELS[dis.equipment] || "").replace(/^[^\s]+\s/, "")}` : "轻症微动");
    const rampLbl = `→ ${an.totalRampDays}天重启${an.extendWeeks ? `(+${an.extendWeeks}周顺延)` : ""}`;
    return `
      <span class="dis-chip ${dis.type}" title="${an.summaryText}" onclick="openDisruptionModal('${targetScope}', '${dis.id}')">
        <span>${icon} ${fmtMD(dis.start_date)}–${fmtMD(dis.end_date)} (${an.durDays}天·${modeLbl}) ${rampLbl}</span>
        <button type="button" class="dis-chip-x" title="删除此事件并恢复原周期" onclick="event.stopPropagation(); deleteDisruption('${targetScope}', '${dis.id}')">×</button>
      </span>
    `;
  }).join("");
  el.innerHTML = `<div class="dis-strip"><strong style="color:var(--amber); font-size:11.5px;">${t("📌 已生效动态调课：", "📌 Active Schedule Disruptions: ")}</strong>${chips}<button class="btn btn-sm" style="margin-left:auto;" onclick="openDisruptionModal('${targetScope}')">${t("＋ 新增", "＋ Add")}</button></div>`;
}

function openDisruptionModal(targetScope = "active", editId = null) {
  const meso = targetScope === "draft" ? APP.draftMeso : APP.mesocycle;
  if (!meso) return;
  APP.disTargetScope = targetScope;
  const existing = editId ? (meso.disruptions || []).find(x => x.id === editId) : null;

  document.getElementById("disModalTitle").textContent = existing
    ? "✏️ 编辑旅游 / 生病中断事件（实时重算后续周期）"
    : "✈️ 添加旅游 / 🤒 生病停练或少练 · 自动重排后续周期";
  document.getElementById("disEditId").value = existing ? existing.id : "";

  const defaultStart = (meso.weeks && meso.weeks[APP.activeWeekIdx])
    ? meso.weeks[APP.activeWeekIdx].start_date
    : (meso.start_date || isoDate(new Date()));
  document.getElementById("disType").value = existing ? existing.type : "travel";
  document.getElementById("disSeverity").value = existing?.severity || "above_neck";
  document.getElementById("disMode").value = existing ? existing.mode : "minimal";
  document.getElementById("disEquip").value = existing?.equipment || "bodyweight";
  document.getElementById("disStart").value = existing ? existing.start_date : defaultStart;
  document.getElementById("disEnd").value = existing ? existing.end_date : addDays(defaultStart, 4);
  document.getElementById("disStrategy").value = existing?.strategy || "shift_extend";
  document.getElementById("disNote").value = existing?.note || "";

  document.getElementById("disDeleteWrap").innerHTML = existing
    ? `<button type="button" class="btn btn-sm btn-danger" onclick="deleteDisruption('${targetScope}', '${existing.id}'); closeDisruptionModal();">${t("🗑️ 删除并恢复原课表", "🗑️ Delete & Restore Schedule")}</button>`
    : "";

  onDisFormChange();
  document.getElementById("disModalBackdrop").classList.add("open");
}

function closeDisruptionModal() { document.getElementById("disModalBackdrop").classList.remove("open"); }

function onDisFormChange() {
  const type = document.getElementById("disType").value;
  const sev = document.getElementById("disSeverity").value;
  const modeSel = document.getElementById("disMode");

  document.getElementById("disSeverityWrap").style.display = type === "illness" ? "flex" : "none";
  document.getElementById("disEquipWrap").style.display = (type === "travel" && modeSel.value === "minimal") ? "flex" : "none";

  // Neck-Check Guard: below_neck / fever forces stop!
  if (type === "illness" && sev === "below_neck") {
    modeSel.value = "stop";
    modeSel.disabled = true;
  } else {
    modeSel.disabled = false;
  }

  const start = document.getElementById("disStart").value;
  let end = document.getElementById("disEnd").value;
  if (start && end && end < start) { end = start; document.getElementById("disEnd").value = end; }

  const draftDis = DisruptionEngine.normalize({
    type, severity: sev, mode: modeSel.value,
    equipment: document.getElementById("disEquip").value,
    start_date: start, end_date: end,
    strategy: document.getElementById("disStrategy").value,
    note: document.getElementById("disNote").value
  });
  const an = DisruptionEngine.analyze(draftDis);
  const sampleDay = DisruptionEngine.buildDisruptionDay(draftDis, 0);
  const sampleItems = sampleDay.items.map(it => {
    const ex = APP.exMap[it.ex_id];
    return `<span class="dis-rec-pill">${ex ? exName(ex) : it.ex_id} · ${it.sets}×${formatItemReps(it.reps)}</span>`;
  }).join("");

  const stagesHtml = an.stages.map((st, i) => `
    <div style="font-family:var(--mono); font-size:11px; color:#fde68a;">
      • 第 ${i + 1} 阶「${st.name}」(${st.days}天)：容量 <strong>${Math.round(st.volMult * 100)}%</strong> · 主项重量 <strong>${Math.round(st.loadDelta * 100)}% 1RM</strong>
      ${st.dropHiit ? " · Z4/Z5降为Z2" : ""}${st.dropPeakClimb ? " · 巅峰抱石降技术局" : ""}${st.dropPlyo ? " · 暂缓跳深/极限挂板" : ""}
    </div>
  `).join("");

  document.getElementById("disLivePreview").innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
      <strong style="color:var(--cyan);">📋 期间推荐方案预览（共 ${an.durDays} 天 · 失训指数 ${an.detrainScore}）</strong>
      <span class="badge" style="color:${an.extendWeeks ? "#6ee7b7" : "var(--cyan)"};">${an.extendWeeks ? `周期自动顺延 +${an.extendWeeks} 周` : "不顺延 · 原时间窗重排"}</span>
    </div>
    <div style="font-size:11.5px; color:${draftDis.type === "illness" ? "#fecaca" : "#bae6fd"};">${sampleDay.dis_banner}</div>
    <div>
      <div style="font-size:11px; color:var(--muted); margin-bottom:4px;">期间每日推荐微课表样本（点击入库后可自由替换/查看 3D 动图）：</div>
      <div style="display:flex; flex-wrap:wrap; gap:5px;">${sampleItems}</div>
    </div>
    <div style="margin-top:4px; padding-top:6px; border-top:1px solid var(--border);">
      <div style="font-size:11px; color:var(--emerald); font-weight:700; margin-bottom:3px;">🔄 归来/病愈后动态周期重启计划（${addDays(draftDis.end_date, 1)} 起共 ${an.totalRampDays} 天）：</div>
      ${stagesHtml}
      <div style="font-size:11px; color:var(--muted); margin-top:4px;">${an.summaryText}</div>
    </div>
  `;
}

async function submitDisruptionForm(ev) {
  ev.preventDefault();
  const editId = document.getElementById("disEditId").value;
  const dis = DisruptionEngine.normalize({
    id: editId || undefined,
    type: document.getElementById("disType").value,
    severity: document.getElementById("disSeverity").value,
    mode: document.getElementById("disMode").value,
    equipment: document.getElementById("disEquip").value,
    start_date: document.getElementById("disStart").value,
    end_date: document.getElementById("disEnd").value,
    strategy: document.getElementById("disStrategy").value,
    note: document.getElementById("disNote").value
  });

  const applyTo = (obj) => {
    if (!obj) return;
    const arr = (obj.disruptions || []).filter(x => x.id !== dis.id);
    arr.push(dis);
    obj.disruptions = arr;
  };

  if (APP.disTargetScope === "draft") {
    applyTo(APP.draftMeso);
    closeDisruptionModal();
    renderPlanner();
    toast("✅ 已更新草稿中断事件与后续波浪预览，点「生成并激活」即可应用！");
  } else {
    applyTo(APP.mesocycle);
    applyTo(APP.draftMeso);
    APP.mesocycle = MesoEngine.synthesize(APP.mesocycle);
    // Jump directly to the week where the disruption starts so the user sees it immediately!
    const wIdx = APP.mesocycle.weeks.findIndex(w => dis.start_date >= w.start_date && dis.start_date <= w.end_date);
    if (wIdx >= 0) APP.activeWeekIdx = wIdx;
    await persistMesocycle();
    closeDisruptionModal();
    renderAll();
    const an = DisruptionEngine.analyze(dis);
    toast(`🚀 已动态重算课表！${dis.type === "travel" ? "✈️旅游" : "🤒生病"} ${an.durDays}天 + ${an.totalRampDays}天重启阶梯${an.extendWeeks ? ` (+${an.extendWeeks}周顺延)` : ""}`);
  }
}

async function deleteDisruption(targetScope, disId) {
  if (targetScope === "draft") {
    APP.draftMeso.disruptions = (APP.draftMeso.disruptions || []).filter(x => x.id !== disId);
    renderPlanner();
    toast("已移除草稿中的中断事件");
  } else {
    APP.mesocycle.disruptions = (APP.mesocycle.disruptions || []).filter(x => x.id !== disId);
    if (APP.draftMeso) APP.draftMeso.disruptions = (APP.draftMeso.disruptions || []).filter(x => x.id !== disId);
    APP.mesocycle = MesoEngine.synthesize(APP.mesocycle);
    if (APP.activeWeekIdx >= APP.mesocycle.weeks.length) APP.activeWeekIdx = 0;
    await persistMesocycle();
    renderAll();
    toast("✅ 已删除中断事件并恢复原周期波浪！");
  }
}

/* =========================================================
   RECOVERY CURVE DASHBOARD RENDERER & INTERACTIVE 168H CANVAS
   ========================================================= */
function setRecoveryOpt(key, val) {
  APP.recDash[key] = val;
  renderRecoveryDashboard();
}
function toggleRecTissue(tk) {
  APP.recDash.visible[tk] = !APP.recDash.visible[tk];
  // Ensure at least 1 tissue stays visible
  if (!Object.values(APP.recDash.visible).some(Boolean)) APP.recDash.visible[tk] = true;
  renderRecoveryDashboard();
}
function focusSingleRecTissue(tk) {
  const allOn = Object.values(APP.recDash.visible).every(Boolean);
  const onlyThis = APP.recDash.visible[tk] && Object.values(APP.recDash.visible).filter(Boolean).length === 1;
  RECOVERY_TISSUES.forEach(t => { APP.recDash.visible[t.key] = onlyThis ? true : (t.key === tk); });
  renderRecoveryDashboard();
}

function drawRecoveryCurveCanvas(canvasId, recSim, opts = {}) {
  if (!recSim || !recSim.series) return;
  const compact = !!opts.compact;
  const h = compact ? 215 : 330;
  const cv = prepCanvas(canvasId, h);
  if (!cv) return;
  const { ctx, w } = cv;
  const padL = 40, padR = 14, padT = compact ? 16 : 24, padB = compact ? 26 : 32;
  const plotW = w - padL - padR, plotH = h - padT - padB;
  const yMin = 35, yMax = 108;
  const xOf = (hour) => padL + (hour / 168) * plotW;
  const yOf = (val) => padT + plotH * (1 - (Math.max(yMin, Math.min(yMax, val)) - yMin) / (yMax - yMin));

  // Physiological Zone Background Bands
  const drawBand = (vLo, vHi, rgba) => {
    const y1 = yOf(vHi), y2 = yOf(vLo);
    ctx.fillStyle = rgba;
    ctx.fillRect(padL, y1, plotW, y2 - y1);
  };
  drawBand(100, yMax, "rgba(16,185,129,0.10)");  // Supercompensation Peak
  drawBand(80,  100,  "rgba(56,189,248,0.05)");  // Peak Ready
  drawBand(65,  80,   "rgba(245,158,11,0.07)");  // Fatigue Caution
  drawBand(yMin, 65,  "rgba(239,68,68,0.10)");   // Collision Danger

  // Horizontal threshold gridlines
  [100, 80, 65, 50].forEach(val => {
    const y = yOf(val);
    ctx.save();
    ctx.strokeStyle = val === 100 ? "rgba(16,185,129,0.55)" : (val === 65 ? "rgba(239,68,68,0.45)" : "rgba(148,163,184,0.18)");
    ctx.setLineDash(val === 100 || val === 65 ? [4, 4] : []);
    ctx.lineWidth = val === 100 ? 1.3 : 1;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    ctx.fillStyle = val === 100 ? "#6ee7b7" : (val === 65 ? "#fca5a5" : "#64748b");
    ctx.font = "700 9.5px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif"; ctx.textAlign = "right";
    ctx.fillText(val + "%", padL - 5, y + 3);
    ctx.restore();
  });

  // Vertical Day Dividers + Highlight Selected Day
  const selDay = opts.selectedDay ?? -1;
  for (let d = 0; d < 7; d++) {
    const xStart = xOf(d * 24), xEnd = xOf((d + 1) * 24), xSess = xOf(d * 24 + 10);
    if (d === selDay) {
      ctx.fillStyle = "rgba(56,189,248,0.09)";
      ctx.fillRect(xStart, padT, xEnd - xStart, plotH);
    }
    if (d > 0) {
      ctx.strokeStyle = "rgba(148,163,184,0.14)";
      ctx.beginPath(); ctx.moveTo(xStart, padT); ctx.lineTo(xStart, padT + plotH); ctx.stroke();
    }
    // Subtle session time tick (10:00)
    ctx.strokeStyle = "rgba(56,189,248,0.12)";
    ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(xSess, padT); ctx.lineTo(xSess, padT + plotH); ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = d === selDay ? "#38bdf8" : "#94a3b8";
    ctx.font = d === selDay ? "800 10.5px -apple-system" : "600 10px -apple-system";
    ctx.textAlign = "center";
    ctx.fillText(wkName(d), (xStart + xEnd) * 0.5, h - (compact ? 8 : 11));
  }

  // Draw Continuous 6-Tissue Recovery Curves
  const vis = opts.visible || { cns: true, back: true, pulley: true, lower: true, push: true, glyco: true };
  RECOVERY_TISSUES.forEach(t => {
    if (!vis[t.key]) return;
    ctx.save();
    ctx.beginPath();
    recSim.series.forEach((pt, idx) => {
      const x = xOf(pt.hour), y = yOf(pt.values[t.key]);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = t.color;
    ctx.lineWidth = compact ? 1.85 : 2.3;
    ctx.lineJoin = "round";
    ctx.stroke();

    // Draw pre-session marker dot on selected day
    if (selDay >= 0) {
      const sx = xOf(selDay * 24 + 10);
      const sy = yOf(recSim.preSession[selDay][t.key]);
      ctx.beginPath(); ctx.arc(sx, sy, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = t.color; ctx.fill();
      ctx.strokeStyle = "#070a0f"; ctx.lineWidth = 1.5; ctx.stroke();
    }
    ctx.restore();
  });

  // Plot Red Collision Markers directly on curve where workout collides with under-recovered tissue!
  (recSim.collisions || []).forEach(col => {
    if (!vis[col.tissueKey]) return;
    const cx = xOf(col.dayIdx * 24 + 10);
    const cy = yOf(col.preVal);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, col.severity === 2 ? 6.5 : 5, 0, Math.PI * 2);
    ctx.fillStyle = col.severity === 2 ? "rgba(239,68,68,0.9)" : "rgba(245,158,11,0.85)";
    ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.4; ctx.stroke();
    if (!compact) {
      ctx.font = "800 9.5px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif"; ctx.fillStyle = "#fff"; ctx.textAlign = "center";
      ctx.fillText("!", cx, cy + 3.2);
    }
    ctx.restore();
  });

  // Compact Legend Strip at top
  ctx.save();
  ctx.textAlign = "left";
  ctx.font = "700 9.5px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  let lx = padL + 4;
  RECOVERY_TISSUES.forEach(t => {
    if (!vis[t.key]) return;
    ctx.fillStyle = t.color;
    ctx.fillText("━ " + tissueShort(t), lx, compact ? 11 : 15);
    lx += compact ? 56 : 66;
  });
  ctx.restore();
  ctx.restore();
}

function renderRecoveryDashboard() {
  const rd = APP.recDash;
  const srcMeso = rd.source === "active" ? APP.mesocycle : APP.draftMeso;
  if (!srcMeso) return;

  const synth = MesoEngine.synthesize({ ...srcMeso, include_deload: false });
  const wk = rd.ab === "B" && synth.weeks[1] ? synth.weeks[1] : synth.weeks[0];
  const bp = normalizeBlueprint(srcMeso.blueprint);
  const sim = RecoveryEngine.simulateWeek(wk, bp, { applyAuto: rd.applyAuto });

  // Sync top controls
  document.getElementById("recSrcDraft").classList.toggle("active", rd.source === "draft");
  document.getElementById("recSrcActive").classList.toggle("active", rd.source === "active");
  document.getElementById("recWkA").classList.toggle("active", rd.ab === "A");
  document.getElementById("recWkB").classList.toggle("active", rd.ab === "B");
  const autoBtn = document.getElementById("recAutoToggle");
  if (autoBtn) {
    autoBtn.className = "pill " + (rd.applyAuto ? "active-green" : "");
    autoBtn.textContent = rd.applyAuto
      ? t(`🫀 实时叠加中 (${getReadinessState().toUpperCase()} · 滑轮${APP.auto.pulley}/10)`, `🫀 Live Overlay ON (${getReadinessState().toUpperCase()} · Pulley ${APP.auto.pulley}/10)`)
      : t("🫀 叠加实时 HRV/滑轮状态 (关)", "🫀 Overlay Live HRV / Pulley (OFF)");
  }

  // 1. 6-System KPI Cards
  const overallAvg = Math.round(
    (RECOVERY_TISSUES.reduce((s, tis) => s + sim.summary[tis.key].avgPre, 0) / RECOVERY_TISSUES.length) * 10
  ) / 10;
  const errCols = sim.collisions.filter(c => c.severity === 2).length;
  const warnCols = sim.collisions.filter(c => c.severity === 1).length;

  document.getElementById("recKpiGrid").innerHTML = `
    <div class="radar-card">
      <div class="radar-val" style="color:${errCols ? "#fca5a5" : (overallAvg >= 85 ? "#6ee7b7" : "#fde68a")};">${overallAvg}%</div>
      <div class="radar-sub" style="color:${errCols ? "#fca5a5" : "#6ee7b7"};">${errCols ? t(`🔴 ${errCols}处低谷碰撞`,`🔴 ${errCols} Collision(s)`) : (warnCols ? t(`🟡 ${warnCols}处偏低提醒`,`🟡 ${warnCols} Low Warning(s)`) : t("🟢 全周0低谷碰撞","🟢 0 Collisions All Week"))}</div>
      <div class="radar-lbl">${t("全周 6 系统综合战前准备度","Weekly 6-System Avg Pre-Session Readiness")}</div>
    </div>
    ${RECOVERY_TISSUES.slice(0, 4).map(tis => {
      const s = sim.summary[tis.key];
      const col = s.minPre < 68 ? "#fca5a5" : (s.minPre < 78 ? "#fde68a" : tis.color);
      return `
        <div class="radar-card" style="cursor:pointer;" title="${t("点击单曲线聚焦","Click to focus curve:")} ${tissueLabel(tis)}" onclick="focusSingleRecTissue('${tis.key}')">
          <div class="radar-val" style="color:${col};">${s.minPre}% <span style="font-size:11px;color:var(--muted);">${t("低谷","Min")}</span></div>
          <div class="radar-sub" style="color:var(--muted);">${t("均值","Avg")} ${s.avgPre}% · ${t("峰值","Peak")} ${s.maxAll}%</div>
          <div class="radar-lbl">${tissueLabel(tis)}</div>
        </div>
      `;
    }).join("")}
    <div class="radar-card">
      <div class="radar-val" style="color:#6ee7b7;">+${sim.totalBoostPct}%</div>
      <div class="radar-sub" style="color:var(--cyan);">${t("τ 恢复速率加权提速","Weighted τ Recovery Boost")}</div>
      <div class="radar-lbl">${t("已选理疗/恢复手段综合收益","Combined Recovery Modality ROI")}</div>
    </div>
  `;

  // 2. Tissue Layer Toggle Pills
  document.getElementById("recTissuePills").innerHTML = RECOVERY_TISSUES.map(tis => {
    const on = rd.visible[tis.key];
    return `<button class="pill" style="${on ? `background:${tis.color}22; border-color:${tis.color}; color:${tis.color};` : "opacity:0.45;"}" onclick="toggleRecTissue('${tis.key}')">${tissueLabel(tis)}</button>`;
  }).join("");

  // 3. Draw 168h Curve Canvas
  drawRecoveryCurveCanvas("chartRecoveryDash", sim, { visible: rd.visible, selectedDay: rd.selectedDay });

  // 4. Day Selector Chips + Detailed Day Pre->Post Inspector
  document.getElementById("recDaySelectPills").innerHTML = WEEKDAY_NAMES.map((dn, i) => {
    const hasErr = sim.collisions.some(c => c.dayIdx === i && c.severity === 2);
    const hasWarn = sim.collisions.some(c => c.dayIdx === i && c.severity === 1);
    const cls = i === rd.selectedDay ? "active" : (hasErr ? "active-red" : (hasWarn ? "active-amber" : ""));
    return `<button class="pill ${cls}" onclick="setRecoveryOpt('selectedDay', ${i})">${wkName(i)}${hasErr ? "🔴" : (hasWarn ? "🟡" : "")}</button>`;
  }).join("");

  const sd = rd.selectedDay;
  const dd = sim.dayData[sd];
  const pre = sim.preSession[sd], post = sim.postSession[sd];
  const dayCols = sim.collisions.filter(c => c.dayIdx === sd);

  document.getElementById("recDayInspector").innerHTML = `
    <div style="margin-top:12px; padding:11px 13px; background:#080c13; border:1px solid var(--border-hi); border-radius:10px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div>
          <strong style="color:var(--cyan); font-size:13.5px;">🔍 ${wkName(sd)} ${t("节点透视：","Inspector: ")}${dayTitleLbl(wk.days[sd])}</strong>
          <span style="font-size:11px; color:var(--muted); margin-left:8px;">🔋 ${t("恢复手段：","Recovery: ")}${dayRecoveryLbl(wk.days[sd])}</span>
        </div>
        ${dd.coldBlunt ? `<span class="badge" style="color:#fca5a5; border-color:#ef4444;">${t("❄️ 冷疗钝化警报：超量恢复收益 -65%","❄️ Cold Blunting Alert: -65% Adaptation")}</span>` : ""}
      </div>
      ${dayCols.length ? `<div style="margin-top:6px; font-size:11.5px; color:#fca5a5;">🛑 ${t("本日碰撞：","Day Collisions: ")}${dayCols.map(c => { const tObj = RECOVERY_TISSUES.find(x => x.key === c.tissueKey); return isEn() ? `${tObj ? tissueLabel(tObj) : c.label} pre-session ${c.preVal}% (residual fatigue from ${wkName(c.causeDay)})` : `${c.label} 开练前仅 ${c.preVal}%（受 ${WEEKDAY_NAMES[c.causeDay]} 残留疲劳影响）`; }).join(" ｜ ")}</div>` : ""}
      <div class="rec-inspector-grid">
        ${RECOVERY_TISSUES.map(tis => {
          const vPre = pre[tis.key], vPost = post[tis.key], drop = Math.round((vPost - vPre) * 10) / 10;
          const isDem = dd.demanded.includes(tis.key);
          const col = vPre < 68 ? "#fca5a5" : (vPre < 80 ? "#fde68a" : (vPre >= 100 ? "#6ee7b7" : "#e2e8f0"));
          return `
            <div class="rec-insp-card" style="${isDem ? `border-color:${tis.color}66;` : ""}">
              <div style="display:flex; justify-content:space-between; font-size:11px; margin-bottom:4px;">
                <strong style="color:${tis.color};">${tissueLabel(tis)}</strong>
                ${isDem ? `<span class="badge" style="color:${tis.color};">${t("主耗能","Primary Load")}</span>` : ""}
              </div>
              <div style="font-family:var(--mono); font-size:14px; font-weight:800; color:${col};">
                ${t("战前","Pre")} ${vPre}% <span style="font-size:11px; color:var(--muted);">→ ${t("战后","Post")} ${vPost}% (${drop >= 0 ? "+" : ""}${drop})</span>
              </div>
              <div style="font-size:10px; color:var(--muted); margin-top:3px;">${tissueDesc(tis)}</div>
            </div>
          `;
        }).join("")}
      </div>
    </div>
  `;

  // 5. 7-Day × 6-Tissue Pre-Session Readiness Heatmap Table
  const cellCls = (v) => v >= 100 ? "rec-cell-super" : (v >= 80 ? "rec-cell-ready" : (v >= 68 ? "rec-cell-warn" : "rec-cell-err"));
  document.getElementById("recMatrixTable").innerHTML = `
    <thead>
      <tr>
        <th>${t("生理组织 / 系统","Physiological Tissue / System")}</th>
        ${WEEKDAY_NAMES.map((dn, i) => `<th style="text-align:center; cursor:pointer; ${i === sd ? "color:var(--cyan);" : ""}" onclick="setRecoveryOpt('selectedDay', ${i})">${wkName(i)}</th>`).join("")}
      </tr>
    </thead>
    <tbody>
      ${RECOVERY_TISSUES.map(tis => `
        <tr>
          <td><strong style="color:${tis.color};">${tissueLabel(tis)}</strong></td>
          ${sim.preSession.map((ps, dIdx) => {
            const v = ps[tis.key];
            const hit = sim.collisions.find(c => c.dayIdx === dIdx && c.tissueKey === tis.key);
            return `<td class="rec-matrix-cell ${cellCls(v)}" style="cursor:pointer;" onclick="setRecoveryOpt('selectedDay', ${dIdx})" title="${wkName(dIdx)} ${tissueLabel(tis)} ${t("战前","Pre")} ${v}%">${v}%${hit ? (hit.severity === 2 ? "🔴" : "⚠️") : ""}</td>`;
          }).join("")}
        </tr>
      `).join("")}
    </tbody>
  `;
  labelWeekCells(document.getElementById("recMatrixTable"));

  // 6. Recovery Modality ROI & Timing Auditor
  const usedCounts = {};
  let coldConflicts = [];
  bp.forEach((slot, i) => {
    (slot.recovery || []).forEach(r => { usedCounts[r] = (usedCounts[r] || 0) + 1; });
    if (sim.dayData[i].coldBlunt) coldConflicts.push(`${wkName(i)} (${dayTitleLbl(wk.days[i])})`);
  });
  const usedList = RECOVERY_MODALITIES.filter(rm => usedCounts[rm.id]);
  document.getElementById("recRoiPanel").innerHTML = `
    ${coldConflicts.length ? `<div class="bp-day-alert err" style="margin-bottom:10px;">❄️ <strong>${t("冷疗时机冲突：","Cold Timing Conflict: ")}</strong>${coldConflicts.join(", ")} ${t("在力量/肌腱日安排了冰浴或 Cryo，已在本看板模型中扣除 65% 超量恢复适应收益！建议改移至周三恢复日或休息日。","schedules Ice Bath/Cryo on a strength/tendon day (-65% supercompensation penalty in model). Move cold exposure to a rest/recovery day.")}</div>` : `<div class="bp-day-alert" style="background:rgba(16,185,129,0.1); border:1px solid rgba(16,185,129,0.35); color:#a7f3d0; margin-bottom:10px;">${t("✅ 恢复窗口零冲突：冷疗/桑拿/漂浮/Compex 均精准匹配非钝化时段，周平均恢复速率提升","✅ Zero recovery window conflicts: cold/heat/float/Compex cleanly timed; weekly avg recovery speed")} <strong>+${sim.totalBoostPct}%</strong>.</div>`}
    <div class="rec-roi-list">
      ${usedList.length ? usedList.map(rm => {
        const bm = MODALITY_RECOVERY_BOOST[rm.id] || {};
        const targets = Object.entries(bm).sort((a,b) => b[1]-a[1]).slice(0, 3)
          .map(([tk, v]) => { const tObj = RECOVERY_TISSUES.find(x => x.key === tk); return `${tObj ? tissueShort(tObj) : tk} +${Math.round(v*100)}%`; }).join(" · ");
        return `
          <div class="rec-roi-card">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong>${recLabel(rm.id)}</strong>
              <span class="badge" style="color:var(--emerald);">${t(`每周 ${usedCounts[rm.id]} 次`, `${usedCounts[rm.id]}× / wk`)}</span>
            </div>
            <div style="font-size:11px; color:var(--cyan); font-family:var(--mono);">${t("τ 加速目标：","τ Boost Targets: ")}${targets}</div>
            <div style="font-size:11px; color:var(--muted);">${isEn() ? (rm.desc_en || rm.desc) : rm.desc}</div>
          </div>
        `;
      }).join("") : `<div style="color:var(--muted); font-size:12px;">${t("本周尚未勾选任何主动恢复手段，可在步骤 3 天卡中点选桑拿/BEMER/漂浮/NSDR。","No recovery modalities selected yet — toggle Sauna / BEMER / Float / NSDR in Step 3.")}</div>`}
    </div>
  `;
}

/* =========================================================
   TAB 3: SCIENTIFIC ANALYTICS (RTS + UNIFIED EWMA sRPE ACWR)
   ========================================================= */
function setAnalyticsSub(sub) {
  APP.analyticsSub = sub;
  document.getElementById("anBtnPlanned").classList.toggle("active", sub === "planned");
  document.getElementById("anBtnExecuted").classList.toggle("active", sub === "executed");
  document.getElementById("analytics-planned").style.display = sub === "planned" ? "block" : "none";
  document.getElementById("analytics-executed").style.display = sub === "executed" ? "block" : "none";
  renderAnalytics();
}

function renderAnalytics() {
  const actionBox = document.getElementById("analyticsActionArea");
  if (APP.analyticsSub === "planned") {
    actionBox.innerHTML = `<button class="btn btn-sm btn-primary" onclick="switchTab('planner')">${t("🎯 微调排班与 1–10 配额", "🎯 Edit Schedule & 1–10 Quotas")}</button>`;
    renderPlannedAnalytics();
  } else {
    const hasDemo = APP.logs.some(l => l.is_demo);
    actionBox.innerHTML = `
      <button class="btn btn-sm btn-emerald" onclick="injectDemoLogs()">${t("🧪 载入 28 天 sRPE + VBT 演示数据", "🧪 Load 28-Day sRPE + VBT Demo")}</button>
      ${hasDemo ? `<button class="btn btn-sm btn-danger" onclick="clearDemoLogs()">${t("🧹 清除演示数据", "🧹 Clear Demo Data")}</button>` : ""}
    `;
    renderExecutedAnalytics();
  }
}

function prepCanvas(canvasId, h = 260) {
  const cv = document.getElementById(canvasId);
  if (!cv) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(320, cv.parentElement.clientWidth - 20);
  cv.style.height = h + "px"; cv.width = w * dpr; cv.height = h * dpr;
  const ctx = cv.getContext("2d");
  ctx.save(); ctx.scale(dpr, dpr); ctx.fillStyle = "#080c13"; ctx.fillRect(0, 0, w, h);
  return { ctx, w, h };
}

function renderPlannedAnalytics() {
  const meso = APP.mesocycle;
  if (!meso || !meso.weeks || !meso.weeks.length) return;
  const audits = meso.weeks.map(w => auditWeek(w));

  // 1. 7-Domain Radar
  const rc = prepCanvas("chartDomainRadar", 270);
  if (rc) {
    const { ctx, w, h } = rc, cx = w * 0.5, cy = h * 0.53, R = Math.min(w, h) * 0.36, N = DOMAIN_META.length;
    for (let ring = 2; ring <= 10; ring += 2) {
      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        const ang = -Math.PI / 2 + (i * 2 * Math.PI) / N, r = (ring / 10) * R;
        const x = cx + Math.cos(ang) * r, y = cy + Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = ring === 2 ? "rgba(16,185,129,0.45)" : "rgba(56,189,248,0.14)";
      ctx.setLineDash(ring === 2 ? [4, 4] : []); ctx.lineWidth = ring === 2 ? 1.5 : 1; ctx.stroke();
    }
    ctx.setLineDash([]);
    DOMAIN_META.forEach((d, i) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / N;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R);
      ctx.strokeStyle = "rgba(148,163,184,0.18)"; ctx.stroke();
      ctx.font = "700 11px -apple-system, sans-serif, 'PingFang SC', 'Microsoft YaHei', sans-serif"; ctx.fillStyle = "#cbd5e1";
      ctx.textAlign = Math.cos(ang) > 0.2 ? "left" : (Math.cos(ang) < -0.2 ? "right" : "center");
      ctx.fillText(`${(isEn() ? DOMAIN_EN_META[d.key].name : d.name).replace(/^[^\s]+\s/, "")} (${meso.priorities[d.key]})`, cx + Math.cos(ang) * (R + 24), cy + Math.sin(ang) * (R + 18) + 4);
    });
    ctx.beginPath();
    DOMAIN_META.forEach((d, i) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / N, r = (Number(meso.priorities[d.key] || 1) / 10) * R;
      const x = cx + Math.cos(ang) * r, y = cy + Math.sin(ang) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath(); ctx.fillStyle = "rgba(56,189,248,0.24)"; ctx.fill(); ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 2.4; ctx.stroke();
    DOMAIN_META.forEach((d, i) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / N, r = (Number(meso.priorities[d.key] || 1) / 10) * R;
      ctx.beginPath(); ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, 4, 0, Math.PI * 2); ctx.fillStyle = d.color; ctx.fill();
    });
    ctx.restore();
  }

  // 2. Weekly RTS Central Stress (CS) vs Peripheral Stress (PS)
  const cc = prepCanvas("chartWeeklyCns", 270);
  if (cc) {
    const { ctx, w, h } = cc, padL = 38, padR = 16, padT = 26, padB = 34, plotW = w - padL - padR, plotH = h - padT - padB;
    const maxVal = Math.max(20, ...audits.map(a => a.rtsTotal)) * 1.15;
    const step = plotW / audits.length;

    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      ctx.strokeStyle = "rgba(148,163,184,0.12)"; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillStyle = "#64748b"; ctx.font = "10px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif"; ctx.textAlign = "right";
      ctx.fillText((maxVal * (1 - i / 4)).toFixed(0), padL - 5, y + 3);
    }

    audits.forEach((a, idx) => {
      const wk = meso.weeks[idx], cx = padL + idx * step + step * 0.5, bw = Math.min(34, step * 0.48);
      const hC = (a.rtsCentral / maxVal) * plotH;
      const hP = (a.rtsPeripheral / maxVal) * plotH;
      // Stacked bar: Central (bottom, cyan/red) + Peripheral (top, violet)
      ctx.fillStyle = wk.is_deload ? "rgba(16,185,129,0.7)" : "rgba(56,189,248,0.75)";
      ctx.fillRect(cx - bw / 2, padT + plotH - hC, bw, hC);
      ctx.fillStyle = wk.is_deload ? "rgba(52,211,153,0.45)" : "rgba(168,85,247,0.65)";
      ctx.beginPath(); ctx.roundRect(cx - bw / 2, padT + plotH - hC - hP, bw, hP, [4, 4, 0, 0]); ctx.fill();

      ctx.fillStyle = "#e2e8f0"; ctx.font = "700 10px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif"; ctx.textAlign = "center";
      ctx.fillText(a.rtsTotal.toFixed(1), cx, padT + plotH - hC - hP - 5);
      ctx.fillStyle = "#94a3b8"; ctx.fillText(`W${wk.week_num}(${wk.ab})`, cx, h - 12);
    });

    ctx.textAlign = "left"; ctx.font = "700 10px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.fillStyle = "#38bdf8"; ctx.fillText(t("■ RTS 中枢应力 (Central)", "■ RTS Central Stress"), padL, 14);
    ctx.fillStyle = "#a855f7"; ctx.fillText(t("■ RTS 外周应力 (Peripheral)", "■ RTS Peripheral Stress"), padL + 155, 14);
    ctx.restore();
  }

  // 3. RP Landmarks
  document.getElementById("plannedWeekFilter").innerHTML = `<button class="pill ${APP.plannedWeekFilter === "avg" ? "active" : ""}" onclick="setPlannedFilter('avg')">${t("负荷周平均", "Load Wk Avg")}</button>` +
    meso.weeks.map((w, i) => `<button class="pill ${APP.plannedWeekFilter === String(i) ? "active" : ""}" onclick="setPlannedFilter('${i}')">W${w.week_num}${w.is_deload ? t("(减)", "(Del)") : ""}</button>`).join("");

  let targetMuscles = {};
  if (APP.plannedWeekFilter === "avg") {
    const loadAudits = audits.filter((_, i) => !meso.weeks[i].is_deload);
    const src = loadAudits.length ? loadAudits : audits;
    MUSCLE_LANDMARKS.forEach(m => { targetMuscles[m.key] = Math.round((src.reduce((s, a) => s + a.muscles[m.key], 0) / src.length) * 10) / 10; });
  } else targetMuscles = audits[Number(APP.plannedWeekFilter) || 0].muscles;

  document.getElementById("muscleLandmarksBox").innerHTML = MUSCLE_LANDMARKS.map(m => {
    const val = targetMuscles[m.key] || 0, maxScale = m.mrv * 1.15, pct = Math.min(100, (val / maxScale) * 100);
    let zoneTxt, zCol;
    if (val < m.mv) { zoneTxt = t("低于维持 (<MV)","Below MV (<MV)"); zCol = "#94a3b8"; }
    else if (val < m.mev) { zoneTxt = t("维持区间 (MV)","Maintenance (MV)"); zCol = "#38bdf8"; }
    else if (val <= m.mav + 2) { zoneTxt = t("最佳生长区 (MEV–MAV)","Optimal Growth (MEV–MAV)"); zCol = "#10b981"; }
    else if (val <= m.mrv) { zoneTxt = t("高载冲刺区 (近MRV)","High Overreach (Near MRV)"); zCol = "#f59e0b"; }
    else { zoneTxt = t("⚠️ 超MRV预警","⚠️ Above MRV!"); zCol = "#ef4444"; }
    return `
      <div class="landmark-row">
        <div class="landmark-head"><span><strong>${lmLabel(m)}</strong></span><span style="font-family:var(--mono); color:${zCol}; font-weight:700;">${val} ${t("组","sets")} · ${zoneTxt}</span></div>
        <div class="landmark-track">
          <div class="landmark-fill" style="width:${pct}%; background:${zCol};"></div>
          <div class="landmark-tick" style="left:${(m.mv / maxScale) * 100}%;" title="MV"></div>
          <div class="landmark-tick" style="left:${(m.mev / maxScale) * 100}%;" title="MEV"></div>
          <div class="landmark-tick" style="left:${(m.mrv / maxScale) * 100}%; background:#ef4444;" title="MRV"></div>
        </div>
        <div style="font-size:10px; font-family:var(--mono); color:var(--muted); margin-top:2px;">MV ${m.mv} | MEV ${m.mev} | MAV ${m.mav} | MRV ${m.mrv} ${t("组/周","sets/wk")}</div>
      </div>
    `;
  }).join("");

  // 4. Full Multi-Week Matrix Table
  const ths = `<th>${t("指标 / 部位","Metric / Muscle")}</th>` + meso.weeks.map(w => `<th>W${w.week_num}(${w.ab})${w.is_deload ? "🌿" : ""}</th>`).join("") + `<th>${t("周期总计","Cycle Total")}</th>`;
  const mkRow = (label, fn, unit = "") => {
    const vals = audits.map(fn);
    const sum = Math.round(vals.reduce((a, b) => a + b, 0) * 10) / 10;
    return `<tr><td><strong>${label}</strong></td>${vals.map(v => `<td class="num">${v}${unit}</td>`).join("")}<td class="num" style="color:#6ee7b7;">${sum}${unit}</td></tr>`;
  };
  document.getElementById("plannedMatrixTable").innerHTML = `
    <thead><tr>${ths}</tr></thead>
    <tbody>
      ${MUSCLE_LANDMARKS.map(m => mkRow(lmLabel(m), a => a.muscles[m.key], t("组","s"))).join("")}
      ${mkRow(t("🧠 RTS 中枢应力 (Central)","🧠 RTS Central Stress"), a => a.rtsCentral, "")}
      ${mkRow(t("💪 RTS 外周应力 (Peripheral)","💪 RTS Peripheral Stress"), a => a.rtsPeripheral, "")}
      ${mkRow(t("🔥 预估 Foster sRPE 负荷","🔥 Est. Foster sRPE Load"), a => a.estSrpe, "")}
      ${mkRow(t("🦴 下肢骨密度冲击 (股骨颈/胫骨)","🦴 Lower Bone Impact (Hip/Tibia)"), a => a.boneLowerContacts, "")}
      ${mkRow(t("🦴 上肢骨密度冲击 (桡骨/肱骨)","🦴 Upper Bone Impact (Radius/Humerus)"), a => a.boneUpperContacts, "")}
      ${mkRow(t("❤️ Zone 2 / Z4-5 时长", "❤️ Zone 2 / Z4–5 Duration"), a => `${a.z2Min}/${a.hiMin}`, "m").replace(/<td class="num" style="color:#6ee7b7;">.*<\/td>/, `<td class="num" style="color:#6ee7b7;">${audits.reduce((s,a)=>s+a.z2Min,0)}/${audits.reduce((s,a)=>s+a.hiMin,0)}m</td>`)}
    </tbody>
  `;
  labelWeekCells(document.getElementById("plannedMatrixTable"));
}

function setPlannedFilter(val) { APP.plannedWeekFilter = val; renderPlannedAnalytics(); }
function setExecWindow(days) { APP.execWindowDays = days; renderExecutedAnalytics(); }

function renderExecutedAnalytics() {
  document.getElementById("execWindowPills").innerHTML = [[7, t("近 7 天","Last 7d")], [28, t("近 28 天","Last 28d")], [90, t("近 90 天","Last 90d")], [9999, t("全部历史","All Time")]]
    .map(([d, lbl]) => `<button class="pill ${APP.execWindowDays === d ? "active" : ""}" onclick="setExecWindow(${d})">${lbl}</button>`).join("");

  const today = new Date(), cutoff = new Date(); cutoff.setDate(today.getDate() - APP.execWindowDays);
  const allLogs = [...APP.logs].sort((a, b) => (a.date || a.saved_at || "").localeCompare(b.date || b.saved_at || ""));
  const winLogs = allLogs.filter(l => APP.execWindowDays >= 9999 || new Date((l.date || (l.saved_at || "").slice(0, 10) || isoDate(today)) + "T00:00:00") >= cutoff);

  // Unified EWMA ACWR (identical math for KPI card and 28-day chart!)
  const ewma = computeEwmaSeries(allLogs, 28);
  const sessions = winLogs.length;
  const totalSrpe = winLogs.reduce((s, l) => s + (Number(l.srpe_load) || (Number(l.cns_load) || 0) * 8), 0);
  const totalTonnage = winLogs.reduce((s, l) => s + (Number(l.tonnage_kg) || 0), 0);
  const avgAdh = sessions ? Math.round(winLogs.reduce((s, l) => s + (Number(l.adherence_pct) || 100), 0) / sessions) : 0;
  const avgPulley = sessions ? (winLogs.reduce((s, l) => s + Number(l.auto?.pulley || 0), 0) / sessions).toFixed(1) : "0.0";
  const allVbt = []; winLogs.forEach(l => (l.vbt_records || []).forEach(r => { if (r.mv) allVbt.push(r.mv); }));
  const avgMv = allVbt.length ? (allVbt.reduce((a, b) => a + b, 0) / allVbt.length).toFixed(2) : "—";

  let acwrTag = t("数据积累中","Building Data"), acwrCol = "#94a3b8";
  if (ewma.acwr > 0) {
    if (ewma.acwr < 0.8) { acwrTag = t("减载/新鲜期","Fresh / Deload"); acwrCol = "#38bdf8"; }
    else if (ewma.acwr <= 1.3) { acwrTag = t("🟢 黄金甜蜜区","🟢 Sweet Spot"); acwrCol = "#10b981"; }
    else if (ewma.acwr <= 1.5) { acwrTag = t("🟡 负荷攀升警戒","🟡 Ramp Warning"); acwrCol = "#f59e0b"; }
    else { acwrTag = t("🔴 伤病高危 (>1.5)","🔴 Injury Risk (>1.5)"); acwrCol = "#ef4444"; }
  }

  document.getElementById("execKpiGrid").innerHTML = `
    <div class="radar-card"><div class="radar-val" style="color:${acwrCol};">${ewma.acwr || "—"}</div><div class="radar-sub" style="color:${acwrCol};">${acwrTag}</div><div class="radar-lbl">${t("统一 EWMA ACWR", "Unified EWMA ACWR")} (ATL ${ewma.atl} / CTL ${ewma.ctl})</div></div>
    <div class="radar-card"><div class="radar-val" style="color:${ewma.tsb >= 0 ? "#6ee7b7" : "#fbbf24"};">${ewma.tsb >= 0 ? "+" : ""}${ewma.tsb}</div><div class="radar-sub" style="color:var(--muted);">${ewma.tsb >= 0 ? t("体能新鲜/超量", "Fresh / Primed") : t("积累疲劳中", "Accumulating Fatigue")}</div><div class="radar-lbl">${t("训练压力平衡 TSB (CTL − ATL)", "Training Stress Balance TSB (CTL − ATL)")}</div></div>
    <div class="radar-card"><div class="radar-val">${totalSrpe.toLocaleString()}</div><div class="radar-sub" style="color:var(--cyan);">${sessions} ${t("课", "sessions")} · ${t("达成率", "Adherence")} ${avgAdh}%</div><div class="radar-lbl">${t("累计 Foster sRPE 负荷", "Total Foster sRPE Load")}</div></div>
    <div class="radar-card"><div class="radar-val">${(totalTonnage / 1000).toFixed(1)} <span style="font-size:12px;color:var(--muted);">${t("吨","t")}</span></div><div class="radar-sub" style="color:var(--muted);">${totalTonnage.toLocaleString()} kg</div><div class="radar-lbl">${t("累计杠铃/器械总吨位", "Total Barbell/Machine Tonnage")}</div></div>
    <div class="radar-card"><div class="radar-val">${avgMv} <span style="font-size:12px;color:var(--muted);">m/s</span></div><div class="radar-sub" style="color:var(--cyan);">${t("Enode Pro 均速", "Enode Pro Avg MV")}</div><div class="radar-lbl">${t("主项 VBT 神经驱动均值", "Primary VBT Mean Velocity")}</div></div>
    <div class="radar-card"><div class="radar-val">${avgPulley} <span style="font-size:12px;color:var(--muted);">/10</span></div><div class="radar-sub" style="color:${Number(avgPulley) >= 2.5 ? "#f59e0b" : "#6ee7b7"};">${Number(avgPulley) >= 2.5 ? "注意滑轮减载" : "肌腱状态良好"}</div><div class="radar-lbl">手指滑轮平均晨僵</div></div>
  `;

  // Chart 1: 28-Day Foster sRPE + Unified EWMA ATL / CTL
  const ac = prepCanvas("chartAcwr", 260);
  if (ac) {
    const { ctx, w, h } = ac, padL = 42, padR = 14, padT = 26, padB = 28, plotW = w - padL - padR, plotH = h - padT - padB;
    const maxL = Math.max(400, ...ewma.series.map(x => Math.max(x.load, x.atl, x.ctl))) * 1.15;
    const step = plotW / ewma.series.length;

    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH * i) / 3;
      ctx.strokeStyle = "rgba(148,163,184,0.12)"; ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillStyle = "#64748b"; ctx.font = "10px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif"; ctx.textAlign = "right";
      ctx.fillText(Math.round(maxL * (1 - i / 3)), padL - 5, y + 3);
    }

    ewma.series.forEach((d, idx) => {
      const cx = padL + idx * step + step * 0.5, bh = (d.load / maxL) * plotH;
      if (d.load > 0) { ctx.fillStyle = "rgba(56,189,248,0.34)"; ctx.fillRect(cx - step * 0.32, padT + plotH - bh, step * 0.64, bh); }
      if (idx % 5 === 0 || idx === ewma.series.length - 1) {
        ctx.fillStyle = "#64748b"; ctx.font = "9px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif"; ctx.textAlign = "center"; ctx.fillText(fmtMD(d.date), cx, h - 10);
      }
    });

    const strokeCurve = (key, col) => {
      ctx.beginPath();
      ewma.series.forEach((d, i) => {
        const cx = padL + i * step + step * 0.5, y = padT + plotH - (d[key] / maxL) * plotH;
        if (i === 0) ctx.moveTo(cx, y); else ctx.lineTo(cx, y);
      });
      ctx.strokeStyle = col; ctx.lineWidth = 2.3; ctx.stroke();
    };
    strokeCurve("ctl", "#10b981");
    strokeCurve("atl", "#38bdf8");

    ctx.textAlign = "left"; ctx.font = "700 10px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.fillStyle = "rgba(56,189,248,0.75)"; ctx.fillText(t("■ 日 Foster sRPE", "■ Daily Foster sRPE"), padL, 14);
    ctx.fillStyle = "#38bdf8"; ctx.fillText(t("— 7日EWMA ATL", "— 7d EWMA ATL"), padL + 112, 14);
    ctx.fillStyle = "#10b981"; ctx.fillText(t("— 28日EWMA CTL", "— 28d EWMA CTL"), padL + 212, 14);
    ctx.restore();
  }

  // Chart 2: Enode Pro VBT Velocity & Weight
  const vc = prepCanvas("chartVbtTrend", 260);
  if (vc) {
    const { ctx, w, h } = vc, liftId = document.getElementById("vbtLiftSelect").value, pts = [];
    allLogs.forEach(l => (l.vbt_records || []).forEach(r => { if (r.ex_id === liftId) pts.push({ date: l.date || (l.saved_at || "").slice(0, 10), ...r }); }));
    if (!pts.length) {
      ctx.fillStyle = "#64748b"; ctx.font = "13px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif"; ctx.textAlign = "center";
      ctx.fillText(t("暂无此主项实测 VBT 记录 — 点课表「📝」录入或点右上角载入演示数据", "No VBT data yet — log sets or load 28d Demo Data"), w / 2, h / 2); ctx.restore();
    } else {
      const padL = 42, padR = 42, padT = 26, padB = 30, plotW = w - padL - padR, plotH = h - padT - padB;
      const maxW = Math.max(...pts.map(p => Math.max(p.weight, p.e1rm || 0))) * 1.12, step = plotW / Math.max(1, pts.length);
      ctx.fillStyle = "#64748b"; ctx.font = "10px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif";
      ctx.textAlign = "right"; ctx.fillText(Math.round(maxW) + "kg", padL - 4, padT + 8);
      ctx.textAlign = "left"; ctx.fillText("0.70m/s", w - padR + 4, padT + 8); ctx.fillText("0.20m/s", w - padR + 4, padT + plotH);
      const y50 = padT + plotH * (1 - (0.50 - 0.20) / 0.50), y30 = padT + plotH * (1 - (0.30 - 0.20) / 0.50);
      ctx.fillStyle = "rgba(16,185,129,0.10)"; ctx.fillRect(padL, y50, plotW, y30 - y50);

      pts.forEach((pt, idx) => {
        const cx = padL + idx * step + step * 0.5, bw = Math.min(28, step * 0.42), bh = (pt.weight / maxW) * plotH;
        ctx.fillStyle = "rgba(56,189,248,0.45)";
        ctx.beginPath(); ctx.roundRect(cx - bw / 2, padT + plotH - bh, bw, bh, [4, 4, 0, 0]); ctx.fill();
        ctx.fillStyle = "#cbd5e1"; ctx.font = "10px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif"; ctx.textAlign = "center";
        ctx.fillText(pt.weight + "kg", cx, padT + plotH - bh - 4);
        ctx.fillStyle = "#64748b"; ctx.fillText(fmtMD(pt.date), cx, h - 10);
      });
      if (pts.some(p => p.mv)) {
        ctx.beginPath();
        let started = false;
        pts.forEach((pt, idx) => {
          if (!pt.mv) return;
          const cx = padL + idx * step + step * 0.5, y = padT + plotH * (1 - Math.max(0, Math.min(1, (pt.mv - 0.20) / 0.50)));
          if (!started) { ctx.moveTo(cx, y); started = true; } else ctx.lineTo(cx, y);
        });
        ctx.strokeStyle = "#f59e0b"; ctx.lineWidth = 2.4; ctx.stroke();
        pts.forEach((pt, idx) => {
          if (!pt.mv) return;
          const cx = padL + idx * step + step * 0.5, y = padT + plotH * (1 - Math.max(0, Math.min(1, (pt.mv - 0.20) / 0.50)));
          ctx.beginPath(); ctx.arc(cx, y, 4, 0, Math.PI * 2); ctx.fillStyle = "#f59e0b"; ctx.fill();
          ctx.fillStyle = "#fde68a"; ctx.font = "700 10px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif"; ctx.textAlign = "center"; ctx.fillText(pt.mv.toFixed(2), cx, y - 8);
        });
      }
      ctx.textAlign = "left"; ctx.font = "700 10px ui-monospace, 'PingFang SC', 'Microsoft YaHei', sans-serif";
      ctx.fillStyle = "#38bdf8"; ctx.fillText(t("■ 重量(kg)", "■ Load (kg)"), padL, 14);
      ctx.fillStyle = "#f59e0b"; ctx.fillText(t("● 首动MV(m/s)", "● Mean Vel (m/s)"), padL + 84, 14);
      ctx.fillStyle = "#10b981"; ctx.fillText(t("░ 0.30-0.50黄金区", "░ 0.30–0.50 Golden"), padL + 195, 14);
      ctx.restore();
    }
  }

  // Executed Muscle vs Planned + Cardio Split + Heatmap + Climbing Terrain
  const execM = { chest: 0, back: 0, shoulder: 0, quads: 0, post: 0, grip: 0, core: 0 };
  let totalZ2 = 0, totalHi = 0, climbSessions = 0, overhangCnt = 0, maxPulley = 0;
  winLogs.forEach(l => {
    Object.keys(execM).forEach(k => execM[k] += Number(l.muscles?.[k] || 0));
    totalZ2 += Number(l.z2_min || 0); totalHi += Number(l.hi_min || 0);
    if (l.terrain || (l.entries || []).some(e => (e.ex_id || "").includes("boulder") || (e.ex_id || "").includes("hang"))) {
      climbSessions++;
      if (l.terrain === "overhang") overhangCnt++;
    }
    maxPulley = Math.max(maxPulley, Number(l.auto?.pulley || 0));
  });
  const weeksSpan = Math.max(1, Math.min(APP.execWindowDays, 28) / 7);
  const planAvg = auditWeek(APP.mesocycle.weeks[0]);

  document.getElementById("execMuscleCompare").innerHTML = MUSCLE_LANDMARKS.map(m => {
    const actualWk = Math.round((execM[m.key] / weeksSpan) * 10) / 10, planWk = Math.max(1, planAvg.muscles[m.key]);
    const ratio = Math.min(100, Math.round((actualWk / planWk) * 100));
    return `
      <div style="margin-bottom:8px;">
        <div style="display:flex; justify-content:space-between; font-size:11.5px; margin-bottom:3px;">
          <span>${lmLabel(m)}</span>
          <span style="font-family:var(--mono); color:var(--cyan);">${t(`实测 ${actualWk} / 计划 ${planWk} 组/周 (${ratio}%)`, `Actual ${actualWk} / Plan ${planWk} sets/wk (${ratio}%)`)}</span>
        </div>
        <div class="landmark-track" style="height:10px;"><div class="landmark-fill" style="width:${ratio}%; background:${m.color};"></div></div>
      </div>
    `;
  }).join("");

  const totCardio = totalZ2 + totalHi, z2Pct = totCardio ? Math.round((totalZ2 / totCardio) * 100) : 0, hiPct = totCardio ? 100 - z2Pct : 0;
  document.getElementById("execCardioSplit").innerHTML = totCardio ? `
    <div style="display:flex; height:14px; border-radius:999px; overflow:hidden; border:1px solid var(--border); margin-bottom:6px;">
      <div style="width:${z2Pct}%; background:#10b981;"></div><div style="width:${hiPct}%; background:#ef4444;"></div>
    </div>
    <div style="font-size:11.5px; font-family:var(--mono); color:var(--muted);">
      Zone 2: <strong style="color:#6ee7b7;">${totalZ2}m (${z2Pct}%)</strong> · Zone 4/5: <strong style="color:#fca5a5;">${totalHi}m (${hiPct}%)</strong>
      ${z2Pct >= 75 ? t(" · ✅ 符合 80/20 极化耐力模型", " · ✅ Matches 80/20 Polarized Model") : t(" · ⚠️ 高强度占比偏高", " · ⚠️ High-Intensity Share Elevated")}
    </div>
  ` : `<div style="font-size:12px; color:var(--muted);">${t("暂无心肺时长数据。", "No cardio duration logged yet.")}</div>`;

  const cols = [];
  for (let w = 11; w >= 0; w--) {
    let cells = "";
    for (let d = 6; d >= 0; d--) {
      const dt = new Date(); dt.setDate(today.getDate() - (w * 7 + d));
      const ds = isoDate(dt), ld = ewma.dayLoadMap[ds] || 0;
      const cls = ld >= 580 ? "hm-l4" : (ld >= 380 ? "hm-l3" : (ld >= 180 ? "hm-l2" : (ld > 0 ? "hm-l1" : "")));
      cells += `<div class="hm-cell ${cls}" title="${ds} · ${Math.round(ld)} sRPE"></div>`;
    }
    cols.push(`<div class="hm-col">${cells}</div>`);
  }
  document.getElementById("execHeatmap").innerHTML = `<div class="heatmap-grid">${cols.join("")}</div>`;
  document.getElementById("execClimbHealth").innerHTML = `
    <div style="font-size:12px; color:var(--muted);">
      ${t("累计攀岩/挂板：","Total Climb/Hang: ")}<strong style="color:#d8b4fe; font-family:var(--mono);">${climbSessions} ${t("次","sessions")}</strong> (${t("大仰角/小扣点","Overhang/Crimp")} ${overhangCnt}) ·
      ${t("峰值滑轮晨僵：","Peak Pulley Stiffness: ")}<strong style="color:${maxPulley >= 3 ? "#ef4444" : "#6ee7b7"}; font-family:var(--mono);">${maxPulley}/10</strong>
    </div>
  `;
}

async function injectDemoLogs() {
  const realLogs = APP.logs.filter(l => !l.is_demo);
  const demo = [], today = new Date();
  const templates = [
    { off: 26, day: "周一", ab: "A", rpe: 8.0, dur: 55, terr: null,      ton: 4280, rtsC: 5.2, rtsP: 4.8, z2: 0, hi: 0, pulley: 0, mv: 0.40, ex: "bb_back_squat", w: 140, r: 4, m: { chest: 3, back: 0, shoulder: 3, quads: 6, post: 5, grip: 1, core: 2 } },
    { off: 25, day: "周二", ab: "A", rpe: 6.5, dur: 90, terr: "vertical", ton: 0,    rtsC: 1.5, rtsP: 2.0, z2: 50, hi: 0, pulley: 1, mv: null, ex: "sp_boulder_tech", w: 0, r: 1, m: { chest: 0, back: 2.2, shoulder: 0, quads: 0, post: 0, grip: 3.5, core: 1.4 } },
    { off: 23, day: "周四", ab: "A", rpe: 8.0, dur: 65, terr: null,      ton: 4850, rtsC: 4.8, rtsP: 6.2, z2: 0, hi: 24, pulley: 1, mv: 0.43, ex: "bb_pause_bench", w: 97.5, r: 5, m: { chest: 10, back: 6, shoulder: 8, quads: 0, post: 0, grip: 3, core: 1 } },
    { off: 21, day: "周六", ab: "A", rpe: 8.5, dur: 75, terr: "overhang", ton: 420,  rtsC: 3.9, rtsP: 3.1, z2: 0, hi: 0, pulley: 1, mv: null, ex: "sp_boulder_project", w: 0, r: 1, m: { chest: 0, back: 4.5, shoulder: 1, quads: 0, post: 0, grip: 7.7, core: 2.8 } },
    { off: 20, day: "周日", ab: "A", rpe: 4.0, dur: 45, terr: null,      ton: 0,    rtsC: 0.5, rtsP: 0.8, z2: 45, hi: 0, pulley: 0, mv: null, ex: "sp_density_hang_40", w: 0, r: 10, m: { chest: 0, back: 0, shoulder: 0, quads: 0, post: 0, grip: 1.5, core: 0 } },

    { off: 19, day: "周一", ab: "B", rpe: 8.5, dur: 55, terr: null,      ton: 5120, rtsC: 5.8, rtsP: 4.6, z2: 0, hi: 0, pulley: 0, mv: 0.38, ex: "bb_conv_deadlift", w: 170, r: 4, m: { chest: 3, back: 2, shoulder: 3, quads: 6, post: 5, grip: 1, core: 2 } },
    { off: 18, day: "周二", ab: "B", rpe: 6.0, dur: 90, terr: "slab",    ton: 0,    rtsC: 1.1, rtsP: 1.4, z2: 55, hi: 0, pulley: 1, mv: null, ex: "sp_boulder_tech", w: 0, r: 1, m: { chest: 0, back: 1.4, shoulder: 0, quads: 0, post: 0, grip: 2.3, core: 1.4 } },
    { off: 16, day: "周四", ab: "B", rpe: 8.0, dur: 65, terr: null,      ton: 4410, rtsC: 4.6, rtsP: 6.0, z2: 0, hi: 16, pulley: 1, mv: 0.44, ex: "bb_ohp", w: 47.5, r: 6, m: { chest: 8, back: 6, shoulder: 9, quads: 0, post: 0, grip: 3, core: 1 } },
    { off: 14, day: "周六", ab: "B", rpe: 8.5, dur: 80, terr: "overhang", ton: 480,  rtsC: 4.1, rtsP: 3.3, z2: 0, hi: 0, pulley: 2, mv: null, ex: "sp_boulder_project", w: 0, r: 1, m: { chest: 0, back: 4.5, shoulder: 1, quads: 0, post: 0, grip: 7.7, core: 2.8 } },
    { off: 13, day: "周日", ab: "B", rpe: 4.0, dur: 45, terr: null,      ton: 0,    rtsC: 0.5, rtsP: 0.8, z2: 45, hi: 0, pulley: 1, mv: null, ex: "sp_density_hang_40", w: 0, r: 10, m: { chest: 0, back: 0, shoulder: 0, quads: 0, post: 0, grip: 1.5, core: 0 } },

    { off: 12, day: "周一", ab: "A", rpe: 8.5, dur: 55, terr: null,      ton: 4620, rtsC: 5.5, rtsP: 5.0, z2: 0, hi: 0, pulley: 0, mv: 0.43, ex: "bb_back_squat", w: 145, r: 4, m: { chest: 3, back: 0, shoulder: 3, quads: 6, post: 5, grip: 1, core: 2 } },
    { off: 11, day: "周二", ab: "A", rpe: 6.5, dur: 95, terr: "vertical", ton: 0,    rtsC: 1.5, rtsP: 2.0, z2: 60, hi: 0, pulley: 1, mv: null, ex: "sp_boulder_tech", w: 0, r: 1, m: { chest: 0, back: 2.2, shoulder: 0, quads: 0, post: 0, grip: 3.5, core: 1.4 } },
    { off: 9,  day: "周四", ab: "A", rpe: 8.5, dur: 65, terr: null,      ton: 5150, rtsC: 5.1, rtsP: 6.5, z2: 0, hi: 24, pulley: 1, mv: 0.46, ex: "bb_pause_bench", w: 100, r: 5, m: { chest: 10, back: 6, shoulder: 8, quads: 0, post: 0, grip: 3, core: 1 } },
    { off: 7,  day: "周六", ab: "A", rpe: 8.5, dur: 75, terr: "overhang", ton: 500,  rtsC: 3.9, rtsP: 3.1, z2: 0, hi: 0, pulley: 1, mv: null, ex: "sp_boulder_project", w: 0, r: 1, m: { chest: 0, back: 4.5, shoulder: 1, quads: 0, post: 0, grip: 7.7, core: 2.8 } },
    { off: 5,  day: "周一", ab: "B", rpe: 8.5, dur: 55, terr: null,      ton: 5250, rtsC: 6.0, rtsP: 4.9, z2: 0, hi: 0, pulley: 0, mv: 0.41, ex: "bb_conv_deadlift", w: 175, r: 4, m: { chest: 3, back: 2, shoulder: 3, quads: 6, post: 5, grip: 1, core: 2 } },
    { off: 4,  day: "周二", ab: "B", rpe: 6.0, dur: 90, terr: "vertical", ton: 0,    rtsC: 1.5, rtsP: 2.0, z2: 55, hi: 0, pulley: 1, mv: null, ex: "sp_boulder_tech", w: 0, r: 1, m: { chest: 0, back: 2.2, shoulder: 0, quads: 0, post: 0, grip: 3.5, core: 1.4 } },
    { off: 2,  day: "周四", ab: "B", rpe: 8.0, dur: 65, terr: null,      ton: 4600, rtsC: 4.8, rtsP: 6.1, z2: 0, hi: 16, pulley: 1, mv: 0.47, ex: "bb_ohp", w: 48, r: 6, m: { chest: 8, back: 6, shoulder: 9, quads: 0, post: 0, grip: 3, core: 1 } },
    { off: 1,  day: "周六", ab: "B", rpe: 8.5, dur: 75, terr: "overhang", ton: 520,  rtsC: 4.0, rtsP: 3.2, z2: 0, hi: 0, pulley: 1, mv: null, ex: "sp_boulder_project", w: 0, r: 1, m: { chest: 0, back: 4.5, shoulder: 1, quads: 0, post: 0, grip: 7.7, core: 2.8 } }
  ];

  templates.forEach((t, idx) => {
    const dt = new Date(); dt.setDate(today.getDate() - t.off);
    const ds = isoDate(dt), exObj = APP.exMap[t.ex] || { name: t.ex };
    const tMult = t.terr ? (0.5 + 0.5 * (TERRAIN_MULT[t.terr] || 1)) : 1;
    const srpe = Math.round(t.rpe * t.dur * tMult);
    demo.push({
      log_id: `demo_${idx}_${Date.now()}`, is_demo: true, date: ds, saved_at: ds + " 19:30",
      mode: `演示周期 · ${t.ab}周 · ${t.day}`, week: t.ab,
      readiness: t.pulley >= 2 ? "yellow" : "green",
      auto: { hrv: t.pulley >= 2 ? "yellow" : "green", vbt: "normal", pulley: t.pulley, patellar: 0 },
      planned_count: 6, completed_count: 6, adherence_pct: 100,
      session_rpe: t.rpe, duration_min: t.dur, srpe_load: srpe, terrain: t.terr,
      rts_central: t.rtsC, rts_peripheral: t.rtsP, tonnage_kg: t.ton, cns_load: Math.round(t.rtsC * 10),
      z2_min: t.z2, hi_min: t.hi, muscles: t.m,
      vbt_records: t.mv ? [{ ex_id: t.ex, name: exObj.name, weight: t.w, sets: 3, reps: t.r, mv: t.mv, vloss: 13, rpe: t.rpe, e1rm: Math.round(t.w * (1 + t.r / 30)) }] : [],
      entries: [{ ex_id: t.ex, name: exObj.name, sets: 3, reps: t.r, weight: t.w, mv: t.mv }],
      note: "Foster sRPE + VBT 演示数据（可一键清除）"
    });
  });

  APP.logs = [...demo.reverse(), ...realLogs];
  if (APP.online) { try { await apiFetch("/api/logs", { method: "PUT", body: JSON.stringify(APP.logs) }); } catch {} }
  renderLogs(); renderAnalytics();
  toast("🧪 已载入 28 天 Foster sRPE + VBT + 岩壁地形演示数据");
}

async function clearDemoLogs() {
  APP.logs = APP.logs.filter(l => !l.is_demo);
  if (APP.online) { try { await apiFetch("/api/logs", { method: "PUT", body: JSON.stringify(APP.logs) }); } catch {} }
  renderLogs(); renderAnalytics(); toast("🧹 已清除全部演示数据");
}

/* =========================================================
   SMART GYM-FLOOR EQUIVALENCE SUBSTITUTION ENGINE & 1350+ LIBRARY
   ========================================================= */
const EQUIV_GROUP_LABELS = {
  quad_squat_bilateral: "双腿蹲/推类 (股四主导)",
  quad_unilateral: "单腿分腿蹲/箭步/上台阶",
  quad_extension_iso: "股四孤立 / 髌腱等长",
  hip_hinge_heavy: "大重量中轴拉/硬拉",
  hip_hinge_rdl: "髋铰链 RDL / 早安 / 摆荡",
  hamstring_knee_flex: "屈膝腘绳肌 (弯举/北欧/GHR)",
  glute_thrust_bridge: "臀推 / 臀桥伸髋",
  chest_press_flat: "平板水平推胸",
  chest_press_incline: "上斜推胸 (锁骨上胸)",
  chest_press_dip: "双杠臂屈伸 / 下斜推胸",
  chest_fly_adduction: "水平内收夹胸 / 飞鸟",
  shoulder_press_vertical: "垂直过头推举 (OHP)",
  shoulder_lateral: "三角肌中束侧平举",
  shoulder_rear_rotator: "后束 / 肩袖外旋 / 下斜方",
  back_vertical_pull: "垂直下拉 / 引体向上",
  back_horizontal_row: "水平划船 (背阔/中背)",
  back_pullover_lat: "直臂下压 / 仰卧拉举",
  biceps_elbow_flex: "肘屈曲 (二头/肱桡弯举)",
  triceps_elbow_ext: "肘伸展 (肱三头孤立)",
  forearm_wrist_grip: "前臂腕屈伸 / 旋转 / 握力",
  calf_plantar_flex: "提踵 / 跟腱跖屈",
  tibialis_dorsi: "胫骨前肌勾脚背屈",
  hip_adductor_abductor: "髋内收 / 外展稳定",
  core_anti_rot_carry: "核心抗旋 / 抗侧屈 / 负重行",
  core_flexion_hang: "悬垂举腿 / 核心屈曲",
  plyo_bone_impact: "下肢跳深 / 超等长骨密度冲击",
  plyo_upper_bone: "上肢骨密度冲击 / PAP (药球/高箱爆发推)",
  mobility_hip_spine: "髋胸踝灵活性与拉伸",
  cardio_steady_z2: "Zone 2 稳态有氧",
  cardio_hiit_z45: "Zone 4/5 高强度间歇",
  climbing_finger_board: "指力板悬垂与等长",
  climbing_wall_boulder: "岩壁抱石专项",
  recovery_modality: "深层恢复与消炎手段"
};

function inferEquivGroup(ex) {
  if (!ex) return "";
  if (ex.equiv_group) return ex.equiv_group;
  const en = (ex.en_name || "").toLowerCase();
  const n = (en + " " + (ex.name || "")).toLowerCase();
  const p = ex.pattern || "";
  // Strict English word-boundary guards BEFORE coarse pattern buckets!
  if (/\bstretch\b|\bpose\b|\bmobility\b/.test(en) || (/\bassisted\b/.test(en) && /\b(hamstring|glute|quad|calf|chest|shoulder|hip|groin|piriformis|back)\b/.test(en) && !/\b(pull[- ]?up|chin[- ]?up|dip|squat|lunge|press|row|curl|raise|crunch|push[- ]?up)\b/.test(en))) return "mobility_hip_spine";
  if (/\bhanging\b/.test(en) && /\b(knee|leg|hip|pike|toe|tuck|raise|lift)\b/.test(en)) return "core_flexion_hang";
  if (/\b(crunch|sit[- ]?up|v[- ]?up|jack[- ]?knife|bicycle|flutter|scissor|leg raise|knee raise)\b/.test(en)) return "core_flexion_hang";
  if (/\b(plank|mountain climber|dead bug|rollout|ab wheel)\b/.test(en)) return "core_anti_rot_carry";
  if (/\b(leg curl|hamstring curl|nordic|ghr)\b/.test(en)) return "hamstring_knee_flex";
  if (p === "水平推") {
    if (n.includes("fly") || n.includes("夹胸") || n.includes("pec deck")) return "chest_fly_adduction";
    if (n.includes("dip") || n.includes("臂屈伸")) return "chest_press_dip";
    if (n.includes("incline") || n.includes("上斜")) return "chest_press_incline";
    if (n.includes("tricep") || n.includes("下压") || n.includes("三头")) return "triceps_elbow_ext";
    return "chest_press_flat";
  }
  if (p === "垂直推") {
    if (n.includes("lateral") || n.includes("侧平") || n.includes("lu raise")) return "shoulder_lateral";
    if (n.includes("tricep") || n.includes("过头臂屈伸")) return "triceps_elbow_ext";
    return "shoulder_press_vertical";
  }
  if (p === "垂直拉") {
    if (n.includes("pullover") || n.includes("直臂") || n.includes("拉举")) return "back_pullover_lat";
    if (n.includes("curl") || n.includes("弯举")) return "biceps_elbow_flex";
    return "back_vertical_pull";
  }
  if (p === "水平拉") return "back_horizontal_row";
  if (p === "肩胛稳定") return "shoulder_rear_rotator";
  if (p === "膝主导") {
    if (n.includes("patellar") || n.includes("extension") || n.includes("髌腱")) return "quad_extension_iso";
    if (n.includes("split") || n.includes("bulgarian") || n.includes("lunge") || n.includes("step") || n.includes("分腿")) return "quad_unilateral";
    if (n.includes("adductor") || n.includes("内收")) return "hip_adductor_abductor";
    return "quad_squat_bilateral";
  }
  if (p === "髋主导") {
    if (n.includes("curl") || n.includes("nordic") || n.includes("ghr") || n.includes("弯举")) return "hamstring_knee_flex";
    if (n.includes("thrust") || n.includes("bridge") || n.includes("臀推")) return "glute_thrust_bridge";
    if (n.includes("rdl") || n.includes("romanian") || n.includes("good morning") || n.includes("swing")) return "hip_hinge_rdl";
    return "hip_hinge_heavy";
  }
  if (p === "全身冲击") return "plyo_bone_impact";
  if (p === "核心抗侧屈") return "core_anti_rot_carry";
  if (p === "核心抗旋") return n.includes("hang") || n.includes("举腿") ? "core_flexion_hang" : "core_anti_rot_carry";
  if (p === "末端关节") {
    if (n.includes("wrist") || n.includes("腕") || n.includes("pronation")) return "forearm_wrist_grip";
    if (n.includes("hang") || n.includes("指力") || n.includes("block")) return "climbing_finger_board";
    if (n.includes("tibialis") || n.includes("胫骨")) return "tibialis_dorsi";
    return "calf_plantar_flex";
  }
  if (n.includes("boulder") || n.includes("抱石")) return "climbing_wall_boulder";
  if (n.includes("z4") || n.includes("z5") || n.includes("sprint")) return "cardio_hiit_z45";
  if (n.includes("zone 2") || n.includes("bike") || n.includes("run") || n.includes("elliptical")) return "cardio_steady_z2";
  // English ExerciseDB keyword safety net
  if (n.includes("leg extension")) return "quad_extension_iso";
  if (n.includes("leg curl") || n.includes("hamstring")) return "hamstring_knee_flex";
  if (n.includes("split squat") || n.includes("lunge") || n.includes("step-up") || n.includes("step up")) return "quad_unilateral";
  if (n.includes("squat") || n.includes("leg press")) return "quad_squat_bilateral";
  if (n.includes("hip thrust") || n.includes("glute bridge")) return "glute_thrust_bridge";
  if (n.includes("romanian") || n.includes("stiff leg") || n.includes("good morning")) return "hip_hinge_rdl";
  if (n.includes("deadlift")) return "hip_hinge_heavy";
  if (n.includes("calf")) return "calf_plantar_flex";
  if (/\b(pulldown|pull[- ]?up|chin[- ]?up)\b/.test(n)) return "back_vertical_pull";
  if (/\b(row|rows|rowing)\b/.test(n)) return "back_horizontal_row";
  if (n.includes("pullover")) return "back_pullover_lat";
  if (n.includes("lateral raise")) return "shoulder_lateral";
  if (n.includes("face pull") || n.includes("rear delt") || n.includes("external rotation")) return "shoulder_rear_rotator";
  if (n.includes("overhead press") || n.includes("shoulder press") || n.includes("military press") || n.includes("arnold")) return "shoulder_press_vertical";
  if (n.includes("incline") && n.includes("press")) return "chest_press_incline";
  if (n.includes("fly") || n.includes("crossover") || n.includes("pec deck")) return "chest_fly_adduction";
  if (n.includes("dip")) return "chest_press_dip";
  if (n.includes("bench press") || n.includes("chest press") || n.includes("push-up") || n.includes("push up")) return "chest_press_flat";
  if (n.includes("tricep") || n.includes("pushdown") || n.includes("skullcrusher")) return "triceps_elbow_ext";
  if (n.includes("wrist")) return "forearm_wrist_grip";
  if (n.includes("curl")) return "biceps_elbow_flex";
  if (n.includes("jump") || n.includes("plyo")) return "plyo_bone_impact";
  if (n.includes("leg raise") || n.includes("crunch") || n.includes("sit-up")) return "core_flexion_hang";
  if (n.includes("plank") || n.includes("pallof") || n.includes("twist") || n.includes("chop")) return "core_anti_rot_carry";
  return "recovery_modality";
}

function getEquivTradeoff(src, cand) {
  const tags = [];
  if (src.equipment === "barbell" && (cand.equipment === "machine" || cand.equipment === "dumbbell")) tags.push(t("脊柱/轴向更友好", "Spine-Friendly"));
  if (src.grip_load === "高" && cand.grip_load === "低") tags.push(t("更护手指握力", "Grip-Friendly"));
  if (src.cns_load === "高" && cand.cns_load !== "高") tags.push(t("更省中枢神经", "Lower CNS"));
  if (cand.equipment !== src.equipment) tags.push(t("换","Alt: ") + eqLabel(cand.equipment).replace(/^[^\s]+\s/, ""));
  if (cand.tier === "core") tags.push(t("⭐核心精选", "⭐Core"));
  return tags.slice(0, 2);
}

function scoreEquivalence(src, cand) {
  if (!src || !cand || src.id === cand.id) return 0;
  const sg = inferEquivGroup(src), cg = inferEquivGroup(cand);
  let score = 0;
  if (sg && sg === cg) {
    score = 92;
    if (cand.tier === "core") score += 4;
    if (cand.media_file) score += 2;
    if (cand.equipment !== src.equipment) score += 1; // Gym-floor alternate equipment bonus
  } else if (src.pattern && src.pattern === cand.pattern) {
    // Check muscle overlap
    const sm = (src.muscles || "").split(/[\/\s,]+/).filter(Boolean);
    const cm = cand.muscles || "";
    const hits = sm.filter(tok => tok.length >= 2 && cm.includes(tok)).length;
    if (hits > 0) score = 74 + Math.min(10, hits * 4) + (cand.tier === "core" ? 3 : 0);
  }
  return Math.min(99, score);
}

function openSwapModal(dIdx, iIdx, fromDrawerExId = null) {
  const day = dIdx >= 0 ? APP.mesocycle.weeks[APP.activeWeekIdx].days[dIdx] : null;
  const srcEx = fromDrawerExId
    ? APP.exMap[fromDrawerExId]
    : (day && iIdx >= 0 ? APP.exMap[day.items[iIdx]?.ex_id] : null);

  APP.swapContext = { dIdx, iIdx, srcEx, viewOnly: dIdx < 0 };
  APP.swapMode = srcEx ? "equiv" : "all";
  APP.swapEqFilter = "all";

  if (dIdx < 0 && srcEx) {
    document.getElementById("swapModalTitle").textContent = `${t("🔄 同效等价平替参考：","🔄 Smart Swap Alternatives: ")}${exName(srcEx)}`;
    document.getElementById("swapSubtitle").textContent = isEn() ? `Swap Group: ${equivLabel(inferEquivGroup(srcEx), srcEx.pattern)} · Click any exercise for 3D Rig / GIF details` : `等价簇：${EQUIV_GROUP_LABELS[inferEquivGroup(srcEx)] || srcEx.pattern} · 点击任意动作直接查看 3D 动图详情`;
  } else if (iIdx === -1) {
    document.getElementById("swapModalTitle").textContent = isEn() ? `➕ Add Exercise to ${wkName(dIdx)}` : `➕ 为 ${day.day} 添加动作`;
    document.getElementById("swapSubtitle").textContent = t(`支持从核心库与 GitHub 1,300+ 全量 3D 动图库中检索`, `Search across Core Library & 1,300+ Extended 3D GIF Library`);
  } else {
    document.getElementById("swapModalTitle").textContent = isEn() ? `⇄ Swap ${wkName(dIdx)}: ${srcEx ? exName(srcEx) : ""}` : `⇄ 替换 ${day.day}：${srcEx ? srcEx.name : ""}`;
    document.getElementById("swapSubtitle").textContent = srcEx
      ? (isEn() ? `Equipment taken? Showing top biomechanical matches for "${equivLabel(inferEquivGroup(srcEx), srcEx.pattern)}" (filter by equipment below)` : `健身房器械被占？已自动置顶「${EQUIV_GROUP_LABELS[inferEquivGroup(srcEx)] || srcEx.pattern}」高等价平替（点下方器械秒滤）`)
      : "";
  }
  document.getElementById("swapSearch").value = "";
  renderSwapControls();
  renderSwapList();
  document.getElementById("swapModalBackdrop").classList.add("open");
}

function closeSwapModal() { document.getElementById("swapModalBackdrop").classList.remove("open"); }

function setSwapMode(mode) {
  APP.swapMode = mode;
  renderSwapControls();
  renderSwapList();
}

function setSwapEqFilter(eq) {
  APP.swapEqFilter = eq;
  renderSwapControls();
  renderSwapList();
}

function renderSwapControls() {
  const hasSrc = !!(APP.swapContext && APP.swapContext.srcEx);
  document.getElementById("swBtnEquiv").style.display = hasSrc ? "inline-block" : "none";
  document.getElementById("swBtnEquiv").classList.toggle("active", APP.swapMode === "equiv");
  document.getElementById("swBtnAll").classList.toggle("active", APP.swapMode === "all");

  document.getElementById("swapEqPills").innerHTML = Object.entries(EQUIP_LABELS).map(([k, lbl]) => {
    const shortLbl = isEn() ? (k === "all" ? "All" : eqLabel(k).replace(/\s*\(.*\)/, "")) : (k === "all" ? "全部器械" : lbl.replace("自由重量-", ""));
    return `<button class="pill ${APP.swapEqFilter === k ? "active" : ""}" style="padding:3px 8px; font-size:11px;" onclick="setSwapEqFilter('${k}')">${shortLbl}</button>`;
  }).join("");
}

function renderSwapList() {
  const q = (document.getElementById("swapSearch").value || "").trim().toLowerCase();
  const { srcEx, viewOnly } = APP.swapContext || {};

  let rows = APP.exercises.filter(e => {
    if (srcEx && e.id === srcEx.id) return false;
    if (APP.swapEqFilter !== "all" && e.equipment !== APP.swapEqFilter) return false;
    if (q) {
      const hay = `${e.name} ${e.en_name} ${e.muscles} ${e.pattern} ${e.raw_equipment || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (APP.swapMode === "equiv" && srcEx) {
    rows = rows.map(e => ({ ex: e, score: scoreEquivalence(srcEx, e) }))
               .filter(x => x.score >= 74)
               .sort((a, b) => b.score - a.score)
               .slice(0, 60);
  } else {
    rows = rows.sort((a, b) => ((b.tier === "core" ? 1 : 0) - (a.tier === "core" ? 1 : 0)))
               .slice(0, 60)
               .map(e => ({ ex: e, score: srcEx ? scoreEquivalence(srcEx, e) : 0 }));
  }

  if (!rows.length) {
    document.getElementById("swapList").innerHTML = `<div style="padding:18px; text-align:center; color:var(--muted); font-size:13px;">${t("当前筛选下暂无匹配平替，试试切换为「全部器械」或「🔍 搜索全库」。","No matching swaps under current filter. Try All Equipment or Search Full Library.")}</div>`;
    return;
  }

  document.getElementById("swapList").innerHTML = rows.map(({ ex: e, score }) => {
    const _mUrl = mediaSrc(e.media_file);
    const thumbHtml = _mUrl
      ? `<img src="${_mUrl}" loading="lazy" decoding="async" onload="this.parentElement.dataset.thumb='ready'" onerror="this.hidden=true;this.parentElement.dataset.thumb='error'" alt="" />`
      : (hasVerified3D(e) ? `<span>🧊</span>` : `<span>📋</span>`);
    const scoreBadge = score >= 90
      ? `<span class="eq-score">${score}% ${t("等价","Match")}</span>`
      : (score >= 74 ? `<span class="eq-score mid">${score}% ${t("近似","Close")}</span>` : "");
    const tradeoffs = srcEx ? getEquivTradeoff(srcEx, e).map(t => `<span class="tradeoff-tag">${t}</span>`).join(" ") : "";
    const clickAction = viewOnly ? `closeSwapModal(); openDrawer('${e.id}')` : `applySwap('${e.id}')`;
    const btnTxt = viewOnly ? t("查看动图","View 3D/GIF") : t("选用替换","Swap In");

    return `
      <div class="swap-item ${score >= 90 ? "swap-top" : ""}" onclick="${clickAction}">
        <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">
          <div class="swap-thumb" ${_mUrl ? 'data-thumb="loading"' : ''}>${thumbHtml}</div>
          <div style="min-width:0;">
            <div style="font-size:13px; font-weight:700; display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
              <span>${exName(e)}</span>
              ${scoreBadge}
              ${tradeoffs}
            </div>
            <div style="font-size:11px; color:var(--muted); font-family:var(--mono); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${e.en_name}</div>
            <div style="font-size:11px; color:var(--cyan); font-family:var(--mono);">${eqLabel(e.equipment)} · ${formatMusclesEn(e)} · 🎯 ${calcTargetLoad(e)}</div>
          </div>
        </div>
        <span class="btn btn-sm ${score >= 90 ? "btn-emerald" : "btn-primary"}" style="flex-shrink:0;">${btnTxt}</span>
      </div>
    `;
  }).join("");
}

function applySwap(exId) {
  const { dIdx, iIdx } = APP.swapContext, ex = APP.exMap[exId], day = APP.mesocycle.weeks[APP.activeWeekIdx].days[dIdx];
  const newItem = { ex_id: exId, sets: 3, reps: ex.default_rx.split("|")[0].replace(/^\d+组\s*×\s*/, "").trim() || "8-10次", rpe: 8, note: ex.vbt_target || "" };
  if (iIdx === -1) day.items.push(newItem); else day.items[iIdx] = newItem;
  closeSwapModal(); renderSchedule(); persistMesocycle(); toast(t(`✅ 已替换为「${ex.name}」并同步重算本周负荷`, `✅ Swapped to "${exName(ex)}" & recalculated weekly load`));
}

function initFilterPills() {
  document.getElementById("eqFilterPills").innerHTML = Object.entries(EQUIP_LABELS).map(([k, lbl]) =>
    `<button class="pill ${APP.filterEq === k ? "active" : ""}" onclick="setFilter('eq','${k}')">${eqLabel(k)}</button>`).join("");
  document.getElementById("domFilterPills").innerHTML = Object.entries(DOMAIN_LABELS).map(([k, lbl]) =>
    `<button class="pill ${APP.filterDom === k ? "active-green" : ""}" onclick="setFilter('dom','${k}')">${domLabel(k)}</button>`).join("");

  const coreCnt = APP.exercises.filter(e => e.tier !== "extended").length;
  const extCnt = APP.exercises.length - coreCnt;
  const v3dCnt = APP.exercises.filter(e => hasVerified3D(e)).length;
  const gifOnlyCnt = APP.exercises.length - v3dCnt;
  const tierEl = document.getElementById("tierFilterPills");
  if (tierEl) {
    tierEl.innerHTML = [
      ["all", t(`🌟 全部 (${APP.exercises.length})`, `🌟 All (${APP.exercises.length})`)],
      ["core", t(`⭐ 核心精选库 (${coreCnt})`, `⭐ Core Library (${coreCnt})`)],
      ["verified3d", t(`🧊 已验证3D动作 (${v3dCnt})`, `🧊 Verified 3D (${v3dCnt})`)],
      ["gifonly", t(`🎬 实拍GIF扩展 (${gifOnlyCnt})`, `🎬 Native GIF Only (${gifOnlyCnt})`)],
      ["extended", t(`🌐 全部扩展库 (${extCnt})`, `🌐 All Extended (${extCnt})`)]
    ].map(([k, lbl]) => `<button class="pill ${APP.filterTier === k ? "active-violet" : ""}" onclick="setFilter('tier','${k}')">${lbl}</button>`).join("");
  }
}

function setFilter(type, val) {
  if (type === "eq") APP.filterEq = val;
  else if (type === "dom") APP.filterDom = val;
  else if (type === "tier") APP.filterTier = val;
  APP.libLimit = 60;
  initFilterPills();
  renderLibrary();
}

function loadMoreLibrary() {
  APP.libLimit += 80;
  renderLibrary();
}

function renderLibrary() {
  const q = (document.getElementById("libSearch").value || "").trim().toLowerCase();
  const filtered = APP.exercises.filter(e => {
    if (APP.filterTier === "core" && e.tier === "extended") return false;
    if (APP.filterTier === "extended" && e.tier !== "extended") return false;
    if (APP.filterTier === "verified3d" && !hasVerified3D(e)) return false;
    if (APP.filterTier === "gifonly" && hasVerified3D(e)) return false;
    if (APP.filterEq !== "all" && e.equipment !== APP.filterEq) return false;
    if (APP.filterDom !== "all" && !(e.domains || []).includes(APP.filterDom)) return false;
    if (q) {
      const hay = `${e.name} ${e.en_name} ${e.muscles} ${e.pattern} ${e.science || ""} ${e.raw_equipment || ""} ${EQUIV_GROUP_LABELS[inferEquivGroup(e)] || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const shown = filtered.slice(0, APP.libLimit);
  document.getElementById("libResultCount").textContent = isEn() ? `Matched ${filtered.length} / ${APP.exercises.length} exercises (showing first ${shown.length})` : `筛选命中 ${filtered.length} / ${APP.exercises.length} 个动作（当前渲染前 ${shown.length} 条）`;
  document.getElementById("libGrid").innerHTML = shown.map(e => {
    const eqGrp = equivLabel(inferEquivGroup(e), e.pattern);
    return `
      <div class="lib-card" onclick="openDrawer('${e.id}')">
        <div class="lib-card-head">
          <div><div class="lib-name">${exName(e)}</div><div class="lib-en">${isEn() ? patLabel(e.pattern) : exSub(e)}</div></div>
          <span class="badge">${e.tier === "extended" ? (hasVerified3D(e) ? t("🧊 3D+GIF", "🧊 3D+GIF") : t("🎬 实拍GIF", "🎬 GIF")) : t("⭐核心", "⭐ Core")}</span>
        </div>
        <div class="badges">
          <span class="badge badge-eq">${eqLabel(e.equipment)}</span>
          ${(e.domains || []).map(d => `<span class="badge badge-dom">${domLabel(d).replace(/^[^\s]+\s/, "")}</span>`).join("")}
          ${hasVerified3D(e)
            ? `<span class="badge" style="color:#7dd3fc;border-color:rgba(56,189,248,0.4);">${t("🧊 3D已验证", "🧊 3D Verified")}</span>`
            : `<span class="badge badge-media">${t("🎬 暗夜GIF", "🎬 Dark GIF")}</span>`}
        </div>
        <div style="font-size:11.5px; color:var(--muted);">${formatMusclesEn(e)} · ${t("平替簇:", "Swap Group:")} ${eqGrp}</div>
        <div class="lib-load">🎯 ${calcTargetLoad(e)}</div>
        <div style="font-size:11px; color:var(--muted); font-family:var(--mono);">${formatRxEn(e)}</div>
      </div>
    `;
  }).join("");

  const rem = filtered.length - shown.length;
  const moreWrap = document.getElementById("libLoadMoreWrap");
  if (moreWrap) {
    moreWrap.innerHTML = rem > 0
      ? `<button class="btn btn-primary" onclick="loadMoreLibrary()">${t(`⬇️ 加载更多动作（还有 ${rem} 个）`, `⬇️ Load More (${rem} remaining)`)}</button>`
      : "";
  }
}

/* =========================================================
   THREE.JS LOADER (LOCAL CACHE -> MULTI-CDN -> 2D FALLBACK)
   ========================================================= */
const ThreeLoader = {
  promise: null,
  status: "idle", // idle | loading | ready | failed
  urls: [
    "/media/three.min.js",
    "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js",
    "https://cdn.jsdelivr.net/npm/three@0.128.0/build/three.min.js",
    "https://unpkg.com/three@0.128.0/build/three.min.js"
  ],
  ensure() {
    if (window.THREE) { this.status = "ready"; return Promise.resolve(window.THREE); }
    if (isStandalone()) { this.status = "failed"; return Promise.reject(new Error("Offline Three.js not embedded")); }
    if (this.promise) return this.promise;
    this.status = "loading";
    this.promise = new Promise((resolve, reject) => {
      let idx = 0;
      const tryNext = () => {
        if (window.THREE) { this.status = "ready"; return resolve(window.THREE); }
        if (idx >= this.urls.length) {
          this.status = "failed";
          this.promise = null;
          return reject(new Error("Three.js 加载失败（离线模式）"));
        }
        const s = document.createElement("script");
        s.src = this.urls[idx++];
        s.async = true;
        s.onload = () => {
          if (window.THREE) { this.status = "ready"; resolve(window.THREE); }
          else tryNext();
        };
        s.onerror = () => { s.remove(); tryNext(); };
        document.head.appendChild(s);
      };
      tryNext();
    });
    return this.promise;
  },
  gltfPromise: null,
  gltfUrls: [
    "/media/GLTFLoader.js",
    "https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js",
    "https://unpkg.com/three@0.128.0/examples/js/loaders/GLTFLoader.js",
    "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/examples/js/loaders/GLTFLoader.js"
  ],
  ensureGLTF() {
    if (window.THREE && window.THREE.GLTFLoader) return Promise.resolve(true);
    if (isStandalone()) return Promise.resolve(false);
    if (this.gltfPromise) return this.gltfPromise;
    this.gltfPromise = new Promise((resolve) => {
      let idx = 0;
      const tryNext = () => {
        if (window.THREE && window.THREE.GLTFLoader) return resolve(true);
        if (idx >= this.gltfUrls.length) { this.gltfPromise = null; return resolve(false); }
        const s = document.createElement("script");
        s.src = this.gltfUrls[idx++];
        s.async = true;
        s.onload = () => {
          if (window.THREE && window.THREE.GLTFLoader) resolve(true);
          else tryNext();
        };
        s.onerror = () => { s.remove(); tryNext(); };
        document.head.appendChild(s);
      };
      tryNext();
    });
    return this.gltfPromise;
  }
};

/* =========================================================
   BIORIG 3D PRO — THREE.JS 360° ANATOMICAL MANNEQUIN ENGINE
   GymVisual-style Matte Grey Sculpted Body + Glowing Crimson Active Muscles
   + Real-time 3D 2-Bone IK + 14 3D Equipment & Climbing Props + Orbit Camera
   ========================================================= */
const BioRig3D = {
  viewMode: (studioStorage.getItem("apex_visual_pref_v53") === "biorig" ? "smart" : (studioStorage.getItem("apex_visual_pref_v53") || "gif_dark")),
  renderer: null,
  scene: null,
  camera: null,
  container: null,
  raf: null,
  mannequin: null,
  props: null,
  ex: null,
  spec: null,
  phase: 0,
  lastTs: 0,
  paused: false,
  speed: 1.0,
  autoOrbit: false,
  focusMode: true,
  showKinematics: true,
  bodyTheme: studioStorage.getItem("apex_3d_theme") || "atlas",
  _fiberTex: null,
  _glbAtlas: { status: "idle", promise: null, mode: null, root: null, muscleMats: {}, boneMats: [], tendonMats: [], headMats: [], bones: {}, bind: {}, rigid: {}, report: null },
  _activeFocus: null,
  _fullCam: { tx: 0, ty: 0.95, tz: 0, az: 0.68, pol: 1.24, r: 2.95 },
  kin: null,
  // Spherical Orbit Camera State
  cam: { az: 0.68, pol: 1.24, r: 2.95, tx: 0, ty: 0.92, tz: 0 },
  drag: { active: false, x: 0, y: 0 },
  _boundHandlers: null,

  // Exact Muscle Group Metadata for HUD Legend
  MUSCLE_ZH: {
    chest: "胸大肌", back: "背阔/中背", traps: "斜方/后束", delts: "三角肌",
    biceps: "肱二头/肱桡", triceps: "肱三头肌", forearms: "前臂/指屈肌",
    abs: "核心腹肌", glutes: "臀大肌", quads: "股四头肌", hamstrings: "腘绳肌",
    calves: "小腿/跟腱", tibialis: "胫骨前肌", patellar: "髌腱(胶原)"
  },
  MUSCLE_EN: {
    chest: "Chest", back: "Lats / Mid-Back", traps: "Traps / Rear Delts", delts: "Delts",
    biceps: "Biceps / Brach.", triceps: "Triceps", forearms: "Forearms / Fingers",
    abs: "Core / Abs", glutes: "Glutes", quads: "Quads", hamstrings: "Hamstrings",
    calves: "Calves / Achilles", tibialis: "Tibialis", patellar: "Patellar Tendon"
  },
  muscleLbl(k) { return isEn() ? (this.MUSCLE_EN[k] || k) : (this.MUSCLE_ZH[k] || k); },

  // Map every exercise (111 core + 1300+ extended) -> 3D Rig Spec
  resolveSpec(ex) {
    const id = ex.id || "";
    const exact = {
      bb_back_squat:          { rig: "squat", style: "back",    prim: ["quads", "glutes"], sec: ["abs", "hamstrings"], label: "杠铃背蹲 · VBT" },
      bb_front_squat:         { rig: "squat", style: "front",   prim: ["quads"], sec: ["glutes", "abs"], label: "杠铃颈前蹲" },
      bb_zercher_squat:       { rig: "squat", style: "zercher", prim: ["quads", "abs"], sec: ["glutes", "biceps"], label: "泽奇深蹲" },
      db_goblet_squat:        { rig: "squat", style: "goblet",  prim: ["quads", "glutes"], sec: ["abs"], label: "高脚杯深蹲" },
      mc_hack_squat:          { rig: "squat", style: "hack",    prim: ["quads"], sec: ["glutes"], label: "哈克深蹲机" },
      mc_leg_press:           { rig: "leg_press", style: "45",  prim: ["quads", "glutes"], sec: ["hamstrings"], label: "45° 倒蹬机" },

      bb_conv_deadlift:       { rig: "deadlift", style: "conv", prim: ["hamstrings", "glutes", "back"], sec: ["quads", "traps"], label: "传统硬拉 (助力带)" },
      bb_sumo_deadlift:       { rig: "deadlift", style: "sumo", prim: ["glutes", "quads", "hamstrings"], sec: ["back"], label: "相扑硬拉" },
      bb_rdl:                 { rig: "rdl", style: "bb",        prim: ["hamstrings", "glutes"], sec: ["back"], label: "杠铃罗马尼亚硬拉" },
      db_bstance_rdl:         { rig: "rdl", style: "bstance",   prim: ["hamstrings", "glutes"], sec: ["abs"], label: "B-Stance 单边RDL" },
      bb_hip_thrust:          { rig: "hip_thrust", style: "bb", prim: ["glutes"], sec: ["hamstrings"], label: "杠铃臀推" },
      bb_seated_good_morning: { rig: "seated_gm", style: "bb",  prim: ["glutes", "hamstrings", "back"], sec: ["abs"], label: "ATG 坐姿早安式" },
      kb_swing:               { rig: "kb_swing", style: "kb",   prim: ["glutes", "hamstrings"], sec: ["abs", "delts"], label: "硬式壶铃摆荡" },
      bw_nordic_curl:         { rig: "nordic", style: "nordic", prim: ["hamstrings"], sec: ["glutes", "calves"], label: "北欧腿弯举 (离心)" },
      bw_ghr:                 { rig: "nordic", style: "ghr",    prim: ["hamstrings", "glutes"], sec: ["back"], label: "GHR 臀腿起身" },

      bb_pause_bench:         { rig: "bench", style: "bar", incline: 0,  prim: ["chest", "triceps"], sec: ["delts"], label: "暂停平板卧推 (停1s)" },
      bb_incline_bench:       { rig: "bench", style: "bar", incline: 30, prim: ["chest", "delts"], sec: ["triceps"], label: "30° 上斜杠铃卧推" },
      bb_floor_press:         { rig: "bench", style: "floor", incline: 0,prim: ["chest", "triceps"], sec: ["delts"], label: "杠铃地板卧推" },
      db_incline_press:       { rig: "bench", style: "db", incline: 30,  prim: ["chest", "delts"], sec: ["triceps"], label: "30° 上斜哑铃卧推" },
      db_flat_press:          { rig: "bench", style: "db", incline: 0,   prim: ["chest"], sec: ["triceps", "delts"], label: "平板哑铃卧推" },
      cb_low_high_fly:        { rig: "cable_fly", style: "low_high", prim: ["chest"], sec: ["delts"], label: "低到高绳索夹胸" },
      cb_high_low_fly:        { rig: "cable_fly", style: "high_low", prim: ["chest"], sec: ["delts"], label: "高位十字绳索夹胸" },
      mc_pec_deck:            { rig: "cable_fly", style: "pec_deck", prim: ["chest"], sec: ["delts"], label: "蝴蝶机夹胸" },
      bw_dips:                { rig: "dips", style: "chest",    prim: ["chest", "triceps"], sec: ["delts"], label: "双杠臂屈伸 (前倾15°)" },
      bw_pushup:              { rig: "pushup", style: "plus",   prim: ["chest", "triceps"], sec: ["abs", "delts"], label: "俯卧撑 + 前锯肌" },

      bb_ohp:                 { rig: "ohp", style: "strict",    prim: ["delts", "triceps"], sec: ["abs", "traps"], label: "站姿杠铃 OHP" },
      bb_push_press:          { rig: "ohp", style: "push",      prim: ["delts", "triceps", "quads"], sec: ["glutes"], label: "借力推举 Push Press" },
      db_single_arm_press:    { rig: "ohp", style: "single_db", prim: ["delts", "triceps"], sec: ["abs"], label: "单臂哑铃推举" },
      db_arnold_press:        { rig: "ohp", style: "arnold",    prim: ["delts"], sec: ["triceps"], label: "阿诺德推举" },
      db_lateral_raise:       { rig: "lateral_raise", style: "db",    prim: ["delts"], sec: ["traps"], label: "哑铃侧平举" },
      cb_lateral_raise:       { rig: "lateral_raise", style: "cable", prim: ["delts"], sec: ["traps"], label: "单臂绳索侧平举" },
      db_lu_raise:            { rig: "lateral_raise", style: "lu",    prim: ["delts", "traps"], sec: ["abs"], label: "吕小军举 (全幅度)" },

      bw_weighted_pullup:     { rig: "pullup", style: "weighted",  prim: ["back", "biceps"], sec: ["forearms", "abs"], label: "负重引体向上" },
      bw_explosive_pullup:    { rig: "pullup", style: "explosive", prim: ["back", "biceps"], sec: ["forearms"], label: "爆发引体 (PV>1.0)" },
      bw_one_arm_assist_pullup:{ rig: "pullup", style: "archer",   prim: ["back", "biceps", "forearms"], sec: ["abs"], label: "弓箭手/单臂辅助引体" },
      bw_lockoff_iso:         { rig: "pullup", style: "lockoff",   prim: ["back", "biceps", "forearms"], sec: ["abs"], label: "90° 等长锁臂" },
      bw_scapular_pullup:     { rig: "pullup", style: "scapular",  prim: ["traps", "back"], sec: ["forearms"], label: "肩胛骨引体激活" },
      cb_half_kneel_pulldown: { rig: "pulldown", style: "half_kneel", prim: ["back"], sec: ["biceps", "abs"], label: "单臂半跪高位下拉" },
      cb_wide_pulldown:       { rig: "pulldown", style: "wide",    prim: ["back"], sec: ["biceps"], label: "宽距高位下拉" },
      bb_landmine_row:        { rig: "row", style: "landmine",     prim: ["back", "traps"], sec: ["biceps", "abs"], label: "地雷架单臂划船" },
      bb_pendlay_row:         { rig: "row", style: "pendlay",      prim: ["back", "traps"], sec: ["hamstrings"], label: "潘德雷爆发划船" },
      db_one_arm_row:         { rig: "row", style: "db_1arm",      prim: ["back"], sec: ["biceps", "forearms"], label: "单臂哑铃划船" },
      mc_chest_supported_row: { rig: "row", style: "chest_sup",    prim: ["back", "traps"], sec: ["biceps"], label: "胸托划船机" },
      db_pullover:            { rig: "pullover", style: "db",      prim: ["back", "chest"], sec: ["triceps"], label: "ATG 哑铃仰卧拉举" },
      cb_straight_arm_pulldown:{ rig: "pullover", style: "cable",  prim: ["back"], sec: ["abs", "triceps"], label: "绳索直臂下压" },
      mc_lat_pullover:        { rig: "pullover", style: "machine", prim: ["back"], sec: ["chest"], label: "器械直臂拉举" },

      bw_skin_the_cat:        { rig: "rings", style: "skin_cat",   prim: ["delts", "back", "abs"], sec: ["biceps"], label: "吊环翻转 Skin the Cat" },
      sp_ring_support:        { rig: "rings", style: "support",    prim: ["chest", "triceps", "abs"], sec: ["delts"], label: "吊环外旋撑起 RTO" },

      db_hammer_curl:         { rig: "curl", style: "hammer",      prim: ["biceps", "forearms"], sec: [], label: "哑铃锤式弯举" },
      db_incline_curl:        { rig: "curl", style: "incline",     prim: ["biceps"], sec: ["forearms"], label: "上斜长头弯举" },
      cb_bayesian_curl:       { rig: "curl", style: "bayesian",    prim: ["biceps"], sec: ["forearms"], label: "绳索背向单臂弯举" },
      cb_triceps_pushdown:    { rig: "triceps", style: "pushdown", prim: ["triceps"], sec: [], label: "绳索三头下压" },
      cb_overhead_triceps:    { rig: "triceps", style: "overhead", prim: ["triceps"], sec: ["abs"], label: "绳索过头三头伸展" },

      mc_patellar_iso:        { rig: "patellar_iso", style: "iso", prim: ["quads"], sec: [], tendon: ["patellar"], label: "髌腱重载等长 · 65°屈膝" },
      mc_lying_leg_curl:      { rig: "leg_curl", style: "lying",   prim: ["hamstrings"], sec: ["calves"], label: "俯卧腿弯举" },
      mc_seated_leg_curl:     { rig: "leg_curl", style: "seated",  prim: ["hamstrings"], sec: ["calves"], label: "坐姿腿弯举" },
      mc_adductor:            { rig: "adductor", style: "machine", prim: ["quads", "glutes"], sec: [], label: "坐姿髋内收" },

      db_atg_split_squat:     { rig: "atg_split", style: "atg",    prim: ["quads", "glutes"], sec: ["calves"], tendon: ["patellar"], label: "ATG 斜板全屈膝分腿蹲" },
      db_bulgarian_split:     { rig: "atg_split", style: "bulgarian", prim: ["quads", "glutes"], sec: ["hamstrings"], label: "保加利亚分腿蹲" },
      sp_atg_poliquin_stepup: { rig: "atg_split", style: "poliquin", prim: ["quads"], sec: ["calves"], tendon: ["patellar"], label: "ATG 斜板 Poliquin 上台阶" },
      sp_atg_sled_reverse:    { rig: "atg_sled", style: "reverse", prim: ["quads"], sec: ["calves"], tendon: ["patellar"], label: "ATG 倒走拉雪橇" },
      bw_ankle_dorsiflexion:  { rig: "atg_split", style: "ankle",  prim: ["calves", "tibialis"], sec: [], label: "动态踝背屈压腿" },
      bw_couch_stretch:       { rig: "atg_split", style: "couch",  prim: ["quads"], sec: ["glutes"], label: "ATG 沙发拉伸" },
      cb_reverse_squat:       { rig: "reverse_squat", style: "cable", prim: ["abs", "quads"], sec: [], label: "ATG 绳索反向深蹲" },

      bw_eccentric_calf:      { rig: "calf", style: "eccentric",   prim: ["calves"], sec: [], tendon: ["calves"], label: "单脚 4.5s 离心提踵" },
      bw_kot_calf:            { rig: "calf", style: "kot",         prim: ["calves"], sec: ["quads"], tendon: ["calves"], label: "ATG 屈膝全幅度提踵" },
      mc_seated_calf_raise:   { rig: "calf", style: "seated",      prim: ["calves"], sec: [], label: "坐姿比目鱼肌提踵" },
      bw_tibialis_raise:      { rig: "tibialis", style: "wall",    prim: ["tibialis"], sec: [], label: "ATG 靠墙胫骨前肌" },

      db_wrist_eccentric_flex:{ rig: "wrist", style: "flex",       prim: ["forearms"], sec: [], label: "哑铃慢离心腕屈曲" },
      db_wrist_eccentric_ext: { rig: "wrist", style: "ext",        prim: ["forearms"], sec: [], label: "哑铃慢离心腕背伸" },
      db_pronation_supination:{ rig: "wrist", style: "hammer",     prim: ["forearms"], sec: [], label: "前臂旋前/旋后抗旋" },

      cb_face_pull:           { rig: "facepull", style: "facepull", prim: ["traps", "delts"], sec: ["back"], label: "绳索面拉 (外旋)" },
      db_ext_rotation:        { rig: "ext_rotation", style: "knee", prim: ["delts", "traps"], sec: [], label: "ATG 膝撑肩外旋" },
      db_trap3_raise:         { rig: "prone_incline", style: "trap3", prim: ["traps", "delts"], sec: ["back"], label: "ATG 下斜方 Trap-3" },
      db_rear_delt_fly:       { rig: "prone_incline", style: "rear_delt", prim: ["delts", "traps"], sec: ["back"], label: "斜凳俯身反向飞鸟" },
      sp_band_ytwl:           { rig: "ytwl", style: "band",         prim: ["traps", "delts"], sec: [], label: "弹力带肩袖 Y-T-W-L" },

      bw_lizard_rotation:     { rig: "lizard", style: "lizard",     prim: ["glutes", "abs", "back"], sec: ["delts"], label: "蜥蜴式胸椎转体" },
      bw_copenhagen:          { rig: "copenhagen", style: "plank",  prim: ["abs", "quads"], sec: ["glutes"], label: "哥本哈根内收肌撑" },
      cb_pallof_press:        { rig: "pallof", style: "pallof",     prim: ["abs"], sec: ["glutes", "delts"], label: "帕洛夫抗旋推举" },
      cb_woodchopper:         { rig: "pallof", style: "chop",       prim: ["abs"], sec: ["delts", "glutes"], label: "绳索伐木旋转" },
      bw_hanging_leg_raise:   { rig: "hanging_leg_raise", style: "hlr", prim: ["abs"], sec: ["forearms", "quads"], label: "悬垂举腿" },
      bw_single_leg_balance:  { rig: "balance", style: "warrior",   prim: ["glutes", "hamstrings"], sec: ["calves", "abs"], label: "闭眼单腿平衡/战士三" },
      bb_hip_airplane:        { rig: "balance", style: "airplane",  prim: ["glutes"], sec: ["hamstrings", "abs"], label: "单腿髋部飞机" },
      bw_90_90_hip:           { rig: "hip_mobility", style: "90_90",prim: ["glutes"], sec: ["hamstrings"], label: "90/90 髋内外旋" },
      sp_atg_pancake:         { rig: "hip_mobility", style: "pancake", prim: ["hamstrings", "glutes"], sec: ["back"], label: "ATG 坐姿分腿前屈" },

      bw_drop_jump:           { rig: "plyo", style: "drop_jump",    prim: ["quads", "calves", "glutes"], sec: [], tendon: ["patellar"], label: "30cm 跳深 (骨密度/PAP)" },
      bw_pogo_hops:           { rig: "plyo", style: "pogo",         prim: ["calves"], sec: ["quads"], tendon: ["calves"], label: "跟腱弹性小跳 Pogo" },
      bw_multi_hops:          { rig: "plyo", style: "multi",        prim: ["calves", "glutes", "quads"], sec: [], label: "多向单脚骨密度跳" },
      sp_box_jump:            { rig: "plyo", style: "box_jump",     prim: ["quads", "glutes", "calves"], sec: [], label: "低冲击跳箱爆发" },
      sp_medball_chest_pass:  { rig: "medball", style: "chest_pass", prim: ["chest", "triceps"], sec: ["delts", "abs"], label: "药球爆发胸推 (上肢骨密度/PAP)" },
      bw_incline_plyo_pushup: { rig: "pushup", style: "incline_plyo", prim: ["chest", "triceps"], sec: ["delts", "abs"], label: "50cm 高箱爆发推起 (护腕成骨)" },
      sp_medball_slam:        { rig: "medball", style: "slam",      prim: ["back", "abs"], sec: ["delts", "triceps"], label: "双臂爆发药球砸地 (零腕冲击)" },

      sp_density_hang_40:     { rig: "hangboard", style: "density40", prim: ["forearms"], sec: ["back"], tendon: ["forearms"], label: "40% 双脚踩地滑轮修复" },
      sp_max_hang_20mm:       { rig: "hangboard", style: "max90",     prim: ["forearms", "back"], sec: ["abs"], tendon: ["forearms"], label: "20mm 7s 极限悬垂 (90%)" },
      sp_repeaters_7_3:       { rig: "hangboard", style: "repeaters", prim: ["forearms", "back"], sec: [], tendon: ["forearms"], label: "7:3 间歇重复悬垂" },
      sp_overcoming_iso_block:{ rig: "hangboard", style: "block",     prim: ["forearms"], sec: ["traps"], tendon: ["forearms"], label: "指力块克服性等长拉" },

      sp_boulder_project:     { rig: "climbing", style: "project",  prim: ["back", "forearms", "abs"], sec: ["biceps", "glutes"], label: "仰角极限抱石 f6c+" },
      sp_boulder_tech:        { rig: "climbing", style: "tech",     prim: ["back", "forearms", "quads"], sec: ["abs"], label: "技术脚法容量抱石" },
      sp_boulder_4x4:         { rig: "climbing", style: "4x4",      prim: ["forearms", "back", "abs"], sec: ["biceps"], label: "抱石 4×4 力量耐力" },
      sp_boulder_arc:         { rig: "climbing", style: "arc",      prim: ["forearms", "back"], sec: ["calves"], label: "ARC 有氧连续攀爬" },

      db_farmers_walk:        { rig: "carry", style: "farmer",      prim: ["forearms", "traps", "abs"], sec: ["glutes"], label: "农夫行走" },
      db_suitcase_carry:      { rig: "carry", style: "suitcase",    prim: ["abs", "forearms"], sec: ["traps"], label: "单手行李箱行走" },

      sp_c2_z4:               { rig: "c2_row", style: "Z4",         prim: ["quads", "back", "glutes"], sec: ["abs", "biceps"], label: "C2 划船 Zone 4 阈值" },
      sp_c2_z5_4x4:           { rig: "c2_row", style: "Z5",         prim: ["quads", "back", "glutes"], sec: ["abs", "biceps"], label: "C2 划船 Zone 5 4×4" },
      sp_c2_z5_sprint:        { rig: "c2_row", style: "Z5+",        prim: ["quads", "back", "glutes"], sec: ["abs"], label: "C2 90s/60s 冲刺" },
      sp_c2_light_recovery:   { rig: "c2_row", style: "Z1",         prim: ["quads", "back"], sec: [], label: "C2 轻松排酸划船" },

      sp_zone2_bike:          { rig: "bike", style: "bike",         prim: ["quads", "calves"], sec: ["glutes"], label: "Zone 2 磁阻单车" },
      sp_zone2_elliptical:    { rig: "bike", style: "elliptical",   prim: ["quads", "glutes"], sec: ["delts"], label: "Zone 2 椭圆机" },
      sp_zone2_run:           { rig: "run", style: "z2",            prim: ["calves", "quads", "hamstrings"], sec: ["glutes"], label: "Zone 2 轻松慢跑" },

      sp_pilates_reformer:    { rig: "recovery", style: "pilates",  prim: ["abs"], sec: ["glutes", "back"], label: "普拉提核心床控制" },
      sp_compex_recovery:     { rig: "recovery", style: "compex",   prim: ["quads", "calves"], sec: [], label: "Compex 主动恢复" },
      sp_nsdr:                { rig: "recovery", style: "nsdr",     prim: [], sec: ["abs"], label: "NSDR 副交感重置" },
      sp_sauna_bemer_air:     { rig: "recovery", style: "sauna",    prim: [], sec: ["quads", "back"], label: "远红外桑拿 + BEMER" },
      sp_cryo_float:          { rig: "recovery", style: "cryo",     prim: [], sec: ["quads", "back"], label: "Cryo 冷疗 + 镁盐漂浮" }
    };
    if (exact[id]) return exact[id];

    // Precision v6.8 Routing for all 1,240+ extended exercises:
    // Priority 1: Audited `ex.rig_spec` (written by audit_and_fix_exercises.py)
    // Priority 2: Strict word-boundary (\b) English biomechanics classifier (zero substring bugs, zero squat default!)
    const eq = (ex.equipment || "bodyweight").toLowerCase();
    const en = (ex.en_name || "").toLowerCase();
    const musTxt = (ex.muscles || "").toLowerCase();

    const deriveMuscleHighlight = (rig, style) => {
      const mMap = {
        squat:             { prim: ["quads", "glutes"], sec: ["abs"] },
        leg_press:         { prim: ["quads", "glutes"], sec: ["hamstrings"] },
        atg_split:         { prim: ["quads", "glutes"], sec: ["hamstrings"] },
        patellar_iso:      { prim: ["quads"], sec: [], tendon: ["patellar"] },
        deadlift:          { prim: ["hamstrings", "glutes", "back"], sec: ["quads"] },
        rdl:               { prim: ["hamstrings", "glutes"], sec: ["back"] },
        leg_curl:          { prim: ["hamstrings"], sec: ["calves"] },
        nordic:            { prim: ["hamstrings"], sec: ["glutes", "calves"] },
        hip_thrust:        { prim: ["glutes"], sec: ["hamstrings"] },
        kickback:          { prim: ["glutes"], sec: ["hamstrings", "abs"] },
        bench:             { prim: ["chest", "triceps"], sec: ["delts"] },
        pushup:            { prim: ["chest", "triceps"], sec: ["abs", "delts"] },
        dips:              { prim: ["chest", "triceps"], sec: ["delts"] },
        cable_fly:         { prim: ["chest"], sec: ["delts"] },
        ohp:               { prim: ["delts", "triceps"], sec: ["abs"] },
        lateral_raise:     { prim: ["delts"], sec: ["traps"] },
        shrug:             { prim: ["traps"], sec: ["forearms"] },
        facepull:          { prim: ["traps", "delts"], sec: ["back"] },
        ext_rotation:      { prim: ["delts", "traps"], sec: [] },
        prone_incline:     { prim: ["delts", "traps"], sec: ["back"] },
        ytwl:              { prim: ["traps", "delts"], sec: [] },
        pullup:            { prim: ["back", "biceps"], sec: ["forearms"] },
        pulldown:          { prim: ["back"], sec: ["biceps"] },
        row:               { prim: ["back", "traps"], sec: ["biceps"] },
        pullover:          { prim: ["back"], sec: ["chest", "triceps"] },
        curl:              { prim: ["biceps"], sec: ["forearms"] },
        triceps:           { prim: ["triceps"], sec: [] },
        wrist:             { prim: ["forearms"], sec: [] },
        calf:              { prim: ["calves"], sec: [] },
        tibialis:          { prim: ["tibialis"], sec: [] },
        adductor:          { prim: ["quads", "glutes"], sec: [] },
        copenhagen:        { prim: ["abs", "quads"], sec: ["glutes"] },
        pallof:            { prim: ["abs"], sec: ["glutes"] },
        hanging_leg_raise: { prim: ["abs"], sec: ["forearms", "quads"] },
        crunch:            { prim: ["abs"], sec: ["quads"] },
        stretch:           { prim: style && style.includes("hamstring") ? ["hamstrings"] : ["glutes", "abs"], sec: ["calves"] },
        hip_mobility:      { prim: ["glutes", "hamstrings"], sec: ["abs"] },
        lizard:            { prim: ["glutes", "abs"], sec: ["back"] },
        plyo:              { prim: ["quads", "calves", "glutes"], sec: [] },
        medball:           { prim: ["chest", "triceps"], sec: ["abs", "delts"] },
        bike:              { prim: ["quads", "calves"], sec: [] },
        run:               { prim: ["calves", "quads"], sec: ["hamstrings"] },
        c2_row:            { prim: ["quads", "back", "glutes"], sec: ["abs"] },
        carry:             { prim: ["forearms", "traps", "abs"], sec: ["glutes"] },
        hangboard:         { prim: ["forearms"], sec: ["back"] },
        climbing:          { prim: ["back", "forearms", "abs"], sec: ["biceps"] },
        rings:             { prim: ["chest", "triceps", "abs"], sec: ["delts"] },
        recovery:          { prim: [], sec: ["abs"] }
      };
      return mMap[rig] || { prim: ["abs"], sec: [] };
    };

    if (ex.rig_verified === true && ex.rig_spec && ex.rig_spec.rig) {
      const hm = deriveMuscleHighlight(ex.rig_spec.rig, ex.rig_spec.style);
      return { ...hm, ...ex.rig_spec, label: ex.name };
    }
    // v6.9 Strict 3D Policy: NEVER guess or fallback-animate unverified extended exercises!
    return null;

    const inferRigFromEnglish = () => {
      const isStretch = /\bstretch\b|\bmobility\b|\bpose\b|\bcat cow\b|\bcobra\b|\bpigeon\b|\bscorpion\b|\bbutterfly\b/.test(en)
        || (/\bassisted\b/.test(en) && /\b(hamstring|glute|quad|calf|chest|pectoral|lat|back|shoulder|tricep|bicep|hip|groin|adductor|piriformis|neck|torso|oblique)\b/.test(en)
            && !/\b(pull[- ]?up|chin[- ]?up|dip|squat|lunge|press|row|curl|raise|crunch|sit[- ]?up|push[- ]?up|deadlift|thrust|bridge|jump)\b/.test(en));
      if (isStretch) {
        if (/\b(hamstring|glute|piriformis)\b/.test(en)) return { rig: "stretch", style: /\bseated\b/.test(en) ? "hamstring_seated" : "hamstring_lying" };
        if (/\b(quad|hip flexor|couch)\b/.test(en)) return { rig: "atg_split", style: "couch" };
        if (/\b(calf|calves|ankle|achilles)\b/.test(en)) return { rig: "atg_split", style: "ankle" };
        if (/\b(chest|pec|shoulder|bicep|tricep|lat|neck)\b/.test(en)) return { rig: "ytwl", style: "band" };
        if (/\b(90|pancake|straddle|butterfly|frog|groin|adductor)\b/.test(en)) return { rig: "hip_mobility", style: "pancake" };
        return { rig: "lizard", style: "lizard" };
      }
      if (/\bhanging\b/.test(en) && /\b(knee|leg|hip|pike|toe|tuck|wiper|raise|lift|crunch)\b/.test(en)) {
        return { rig: "hanging_leg_raise", style: /\b(knee|tuck)\b/.test(en) ? "knee_raise" : "hlr" };
      }
      if (/\b(toes to bar|captains? chair|roman chair|vertical (knee|leg) raise)\b/.test(en)) {
        return { rig: "hanging_leg_raise", style: /\b(knee|tuck)\b/.test(en) ? "knee_raise" : "hlr" };
      }
      if (/\b(side plank|copenhagen)\b/.test(en)) return { rig: "copenhagen", style: "plank" };
      if (/\b(plank|mountain climber|bear crawl|hollow|dead bug|ab wheel|wheel roller|roll[- ]?out)\b/.test(en)) return { rig: "crunch", style: "plank" };
      if (/\b(crunch|sit[- ]?up|situp|v[- ]?up|v[- ]?sit|jack[- ]?knife|bicycle|air bike|flutter|scissor|heel touch|toe touch|dragon flag|lying leg raise|knee tuck)\b/.test(en)) {
        const st = /\b(bicycle|air bike|flutter|scissor)\b/.test(en) ? "bicycle"
          : (/\b(v[- ]?up|jack[- ]?knife|lying leg raise|dragon flag)\b/.test(en) ? "v_up"
          : (/\bsit[- ]?up|situp\b/.test(en) ? "situp" : "crunch"));
        return { rig: "crunch", style: st };
      }
      if (/\b(pallof|wood ?chop|russian twist|torso twist|cable twist|side bend|windmill)\b/.test(en)) return { rig: "pallof", style: /\b(chop|twist|rotation|windmill)\b/.test(en) ? "chop" : "pallof" };
      if (/\b(leg curl|hamstring curl|nordic|ghr)\b/.test(en)) return { rig: /\b(nordic|ghr)\b/.test(en) ? "nordic" : "leg_curl", style: /\bseated\b/.test(en) ? "seated" : "lying" };
      if (/\b(leg extension|patellar)\b/.test(en)) return { rig: "patellar_iso", style: "iso" };
      if (/\b(hip adduction|hip abduction|adductor|abductor)\b/.test(en)) return { rig: "adductor", style: "machine" };
      if (/\b(kickback|donkey kick|fire hydrant|glute extension|hip extension)\b/.test(en) && !/\b(tricep|arm)\b/.test(en)) return { rig: "kickback", style: "quadruped" };
      if (/\b(hip thrust|glute bridge|bridge)\b/.test(en)) return { rig: "hip_thrust", style: "bb" };
      if (/\b(tibialis|dorsiflexion)\b/.test(en)) return { rig: "tibialis", style: "wall" };
      if (/\b(calf|calves|soleus|heel raise)\b/.test(en)) return { rig: "calf", style: /\bseated\b/.test(en) ? "seated" : "eccentric" };
      if (/\bswing\b/.test(en)) return { rig: "kb_swing", style: "kb" };
      if (/\b(good morning|hyperextension|back extension|superman)\b/.test(en)) return { rig: /\bseated\b/.test(en) ? "seated_gm" : "rdl", style: "bb" };
      if (/\b(romanian|rdl|stiff[- ]?leg)\b/.test(en) && /\bdeadlift\b/.test(en)) return { rig: "rdl", style: eq === "dumbbell" ? "bstance" : "bb" };
      if (/\b(deadlift|clean|snatch)\b/.test(en)) return { rig: "deadlift", style: /\bsumo\b/.test(en) ? "sumo" : "conv" };
      if (/\b(split squat|bulgarian|lunge|step[- ]?up|poliquin|pistol)\b/.test(en)) return { rig: "atg_split", style: /\bbulgarian\b/.test(en) ? "bulgarian" : "atg" };
      if (/\bleg press\b/.test(en)) return { rig: "leg_press", style: "45" };
      if (/\b(hack squat|sled squat)\b/.test(en)) return { rig: "squat", style: "hack" };
      if (/\b(squat|wall sit|thruster)\b/.test(en)) return { rig: "squat", style: /\bfront\b/.test(en) ? "front" : (/\bgoblet\b/.test(en) || eq === "dumbbell" ? "goblet" : "back") };
      if (/\b(push[- ]?up|pushup)\b/.test(en)) return { rig: "pushup", style: /\b(incline|plyo|box)\b/.test(en) ? "incline_plyo" : "plus" };
      if (/\b(dip|dips)\b/.test(en)) return { rig: "dips", style: "chest" };
      if (/\b(pec deck|chest fly|crossover|fly|flye|flys|flyes)\b/.test(en) && !/\b(rear|reverse|bent[- ]?over|prone)\b/.test(en)) return { rig: "cable_fly", style: /\b(pec deck|machine|seated)\b/.test(en) ? "pec_deck" : "low_high" };
      if (/\b(bench press|chest press|floor press)\b/.test(en)) return { rig: "bench", style: /\bfloor\b/.test(en) ? "floor" : (eq === "dumbbell" ? "db" : "bar"), incline: /\bincline\b/.test(en) ? 30 : (/\bdecline\b/.test(en) ? -15 : 0) };
      if (/\bshrug\b/.test(en)) return { rig: "shrug", style: eq === "dumbbell" ? "db" : "bar" };
      if (/\b(pullover|straight[- ]?arm pulldown)\b/.test(en)) return { rig: "pullover", style: eq === "cable" ? "cable" : "db" };
      if (/\b(pull[- ]?up|pullup|chin[- ]?up|chinup|muscle[- ]?up)\b/.test(en)) return { rig: "pullup", style: "weighted" };
      if (/\b(pulldown|pull[- ]?down)\b/.test(en)) return { rig: "pulldown", style: /\b(one[- ]?arm|single[- ]?arm|kneeling)\b/.test(en) ? "half_kneel" : "wide" };
      if (/\b(row|rows|rowing)\b/.test(en)) return { rig: "row", style: /\b(chest[- ]?supported|incline|prone)\b/.test(en) ? "chest_sup" : (/\b(seated|cable|machine)\b/.test(en) ? "seated_cable" : (eq === "dumbbell" ? "db_1arm" : "pendlay")) };
      if (/\bface pull\b/.test(en)) return { rig: "facepull", style: "facepull" };
      if (/\b(external rotation|internal rotation|rotator cuff)\b/.test(en)) return { rig: "ext_rotation", style: "knee" };
      if (/\b(rear delt|reverse fly|bent[- ]?over.*raise|trap[- ]?3)\b/.test(en)) return { rig: "prone_incline", style: /\btrap\b/.test(en) ? "trap3" : "rear_delt" };
      if (/\bfront raise\b/.test(en)) return { rig: "lateral_raise", style: "front" };
      if (/\b(lateral raise|side raise|lu raise)\b/.test(en)) return { rig: "lateral_raise", style: eq === "cable" ? "cable" : "db" };
      if (/\b(shoulder press|overhead press|military press|arnold|push press)\b/.test(en)) return { rig: "ohp", style: /\barnold\b/.test(en) ? "arnold" : (eq === "dumbbell" ? "single_db" : "strict") };
      if (/\b(wrist|pronation|supination|forearm|finger)\b/.test(en)) return { rig: "wrist", style: /\b(pronation|supination)\b/.test(en) ? "hammer" : (/\b(reverse|ext)\b/.test(en) ? "ext" : "flex") };
      if (/\b(tricep|triceps|pushdown|skull[- ]?crusher|french press|kickback)\b/.test(en)) return { rig: "triceps", style: /\b(overhead|french|skull|lying)\b/.test(en) ? "overhead" : "pushdown" };
      if (/\b(curl|curls|bicep|biceps)\b/.test(en)) return { rig: "curl", style: /\b(incline|preacher)\b/.test(en) ? "incline" : (eq === "cable" ? "bayesian" : "hammer") };
      if (/\b(jump|plyo|burpee|hop|skater|high knees)\b/.test(en)) return { rig: "plyo", style: /\bbox\b/.test(en) ? "box_jump" : "pogo" };
      if (/\b(bike|cycle|elliptical)\b/.test(en)) return { rig: "bike", style: /\belliptical\b/.test(en) ? "elliptical" : "bike" };
      if (/\b(run|sprint|jog|walk)\b/.test(en)) return { rig: "run", style: "z2" };
      if (/\b(farmer|suitcase|carry)\b/.test(en)) return { rig: "carry", style: "farmer" };
      if (/腹|核心|ab|core/.test(musTxt)) return { rig: "crunch", style: "crunch" };
      if (/腘绳肌|hamstring/.test(musTxt)) return { rig: "leg_curl", style: "lying" };
      if (/胸|chest|pec/.test(musTxt)) return { rig: "bench", style: eq === "dumbbell" ? "db" : "bar", incline: 0 };
      if (/背|lat|back/.test(musTxt)) return { rig: "row", style: "seated_cable" };
      return { rig: "lizard", style: "lizard" };
    };

    const inferred = inferRigFromEnglish();
    const hm = deriveMuscleHighlight(inferred.rig, inferred.style);
    return { ...hm, ...inferred, label: ex.name };
  },

  // ---------- 3D Math & Analytical 2-Bone IK ----------
  lerp(a, b, t) { return a + (b - a) * t; },
  clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); },
  smooth(t) { t = this.clamp(t, 0, 1); return t * t * (3 - 2 * t); },
  v3(x, y, z) { return new THREE.Vector3(x, y, z); },

  tempoWave(p, eEnd = 0.46, hEnd = 0.56, cEnd = 0.86) {
    if (p < eEnd) return { val: this.smooth(p / eEnd), stage: "ECCENTRIC 离心控制", color: "#38bdf8" };
    if (p < hEnd) return { val: 1, stage: "PAUSE 底部停顿", color: "#f59e0b" };
    if (p < cEnd) return { val: 1 - this.smooth((p - hEnd) / (cEnd - hEnd)), stage: "CONCENTRIC 爆发向心", color: "#10b981" };
    return { val: 0, stage: "LOCKOUT 顶峰锁定", color: "#94a3b8" };
  },

  // Exact 3D Two-Bone IK Solver with Pole Vector (Zero flipping, Zero stretching)
  solveIK3D(A, B, L1, L2, poleDir) {
    const ab = B.clone().sub(A);
    const rawD = ab.length();
    const d = this.clamp(rawD, Math.abs(L1 - L2) + 0.015, L1 + L2 - 0.015);
    const dir = rawD > 1e-4 ? ab.clone().divideScalar(rawD) : new THREE.Vector3(0, -1, 0);

    // Project poleDir perpendicular to AB
    const pProj = poleDir.clone().sub(dir.clone().multiplyScalar(poleDir.dot(dir)));
    if (pProj.lengthSq() < 1e-5) {
      pProj.set(0, 0, 1);
      pProj.sub(dir.clone().multiplyScalar(pProj.dot(dir)));
      if (pProj.lengthSq() < 1e-5) pProj.set(1, 0, 0);
    }
    pProj.normalize();

    const cosA = this.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    return A.clone()
      .addScaledVector(dir, L1 * cosA)
      .addScaledVector(pProj, L1 * sinA);
  },

  angleDeg3D(A, B, C) {
    const u = A.clone().sub(B).normalize();
    const v = C.clone().sub(B).normalize();
    return Math.round(Math.acos(this.clamp(u.dot(v), -1, 1)) * 180 / Math.PI);
  },

  // ---------- High-Def 256×256 Medical Myofibril Striation & Perimysium Texture (Cached) ----------
  getFiberTexture() {
    if (this._fiberTex) return this._fiberTex;
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#808080";
    ctx.fillRect(0, 0, 256, 256);
    // Longitudinal muscle fascicle bundles (primary & secondary striations)
    for (let x = 0; x < 256; x++) {
      const fascicle = Math.sin(x * 0.42) * 34 + Math.sin(x * 1.15) * 20 + Math.sin(x * 2.8) * 10;
      const g = Math.max(18, Math.min(242, Math.round(128 + fascicle)));
      ctx.fillStyle = `rgb(${g},${g},${g})`;
      ctx.fillRect(x, 0, 1, 256);
    }
    // Fine perimysium connective-tissue micro-streaks along myofibril axis (Y)
    for (let i = 0; i < 420; i++) {
      const x = (i * 47) % 256;
      const y = (i * 71) % 256;
      const h = 24 + (i % 64);
      const bright = (i % 3 === 0) ? 215 : 52;
      ctx.fillStyle = `rgba(${bright},${bright},${bright},0.30)`;
      ctx.fillRect(x, y, 1.2, h);
    }
    // Subtle translucent white-tendon end-taper cross-sheen near muscle insertion zones
    const gradTop = ctx.createLinearGradient(0, 0, 0, 34);
    gradTop.addColorStop(0, "rgba(235,235,235,0.42)");
    gradTop.addColorStop(1, "rgba(128,128,128,0)");
    ctx.fillStyle = gradTop; ctx.fillRect(0, 0, 256, 34);
    const gradBot = ctx.createLinearGradient(0, 222, 0, 256);
    gradBot.addColorStop(0, "rgba(128,128,128,0)");
    gradBot.addColorStop(1, "rgba(235,235,235,0.42)");
    ctx.fillStyle = gradBot; ctx.fillRect(0, 222, 256, 34);

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 2);
    this._fiberTex = tex;
    return tex;
  },

  // ---------- Z-ANATOMY / MEDICAL ATLAS GLB ENGINE (v6.0) ----------
  // Supports BOTH: (1) Mixamo/Humanoid SkinnedMesh GLB & (2) Zero-Mixamo Rigid11 Articulated GLB
  GLB_MUSCLE_MATCHERS: [
    ["patellar",   /m_patellar|patell|quadriceps_tendon/i],
    ["tibialis",   /m_tibialis|tibialis_ant|perone|fibular|extensor_digitorum_longus/i],
    ["calves",     /m_calves|gastroc|soleus|achilles|calcaneal|plantaris|calf/i],
    ["hamstrings", /m_hamstrings|biceps_femoris|semitend|semimemb|hamstring/i],
    ["quads",      /m_quads|rectus_femoris|vastus_|sartorius|quad|adductor|gracilis/i],
    ["glutes",     /m_glutes|glute|piriformis/i],
    ["chest",      /m_chest|pectoral|pec_/i],
    ["delts",      /m_delts|deltoid|delt/i],
    ["traps",      /m_traps|trapezius|infraspin|supraspin|rhomboid|teres_minor|trap/i],
    ["back",       /m_back|latissimus|teres_major|erector|longissimus|iliocostalis|lat_/i],
    ["abs",        /m_abs|abdominis|oblique|obliquus|serratus_ant|core|rectus_sheath/i],
    ["biceps",     /m_biceps|biceps_brachii|brachialis|bicep/i],
    ["triceps",    /m_triceps|triceps|anconeus/i],
    ["forearms",   /m_forearms|brachioradialis|pronator|supinator|flexor_carpi|extensor_carpi|flexor_digitorum|extensor_digitorum|forearm|hand/i]
  ],

  classifyGLBMaterial(name) {
    const s = String(name || "").toLowerCase().replace(/[\s.-]+/g, "_");
    for (let i = 0; i < this.GLB_MUSCLE_MATCHERS.length; i++) {
      const [key, rx] = this.GLB_MUSCLE_MATCHERS[i];
      if (rx.test(s)) return key;
    }
    if (/m_bone|bone|skeleton|clavicle|sternum|rib|pelvis|femur|tibia|humerus|radius|ulna|scapula|vertebra/i.test(s)) return "__bone";
    if (/m_tendon|tendon|aponeurosis|fascia|ligament|cartilage/i.test(s)) return "__tendon";
    if (/m_head|skull|cranium|head|face|mandible/i.test(s)) return "__head";
    return "__other";
  },

  async ensureAtlasGLB() {
    const A = this._glbAtlas;
    if (A.status === "ready") return A;
    if (A.status === "missing") return null;
    if (A.promise) return A.promise;

    A.status = "loading";
    A.promise = (async () => {
      const hasGLTF = await ThreeLoader.ensureGLTF();
      if (!hasGLTF || !window.THREE || !window.THREE.GLTFLoader) {
        A.status = "missing";
        return null;
      }
      const loader = new THREE.GLTFLoader();

      let atlas=window.__APEX_GLB_B64__;
      if(!studioStart.offline && !atlas){
        atlas=await new Promise(resolve=>{
          const handle=event=>{
            if(event.source!==parent || event.data?.type!=='motion-atlas')return;
            clearTimeout(timeout);window.removeEventListener('message',handle);resolve(event.data.atlas);
          };
          const timeout=setTimeout(()=>{window.removeEventListener('message',handle);resolve(null);},31000);
          window.addEventListener('message',handle);
          parent.postMessage({type:'motion-atlas-request'},'*');
        });
        if(!atlas){A.status='idle';A.promise=null;return null;}
      }
      if (typeof atlas === "string" && atlas.length > 64) {
        try {
          const bin = atob(atlas);
          const buf = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
          const gltf = await new Promise((res, rej) => loader.parse(buf.buffer, "", res, rej));
          this.initAtlasFromGLTF(gltf);
          return A;
        } catch (err) {
          console.warn("[APEX BioRig3D v6.0] Inline GLB parse failed:", err);
        }
      }

      // Priority 2: Local server /media/anatomy_atlas.glb (skip in standalone offline mode!)
      if (isStandalone()) { A.status = "missing"; return null; }
      try {
        const resp = await fetch("/media/anatomy_atlas.glb?v=68", { cache: "no-store" });
        if (!resp.ok) {
          A.status = "missing";
          return null;
        }
        const ab = await resp.arrayBuffer();
        const gltf = await new Promise((res, rej) => loader.parse(ab, "/media/", res, rej));
        this.initAtlasFromGLTF(gltf);
        return A;
      } catch (err) {
        A.status = "missing";
        return null;
      }
    })();
    return A.promise;
  },

  initAtlasFromGLTF(gltf) {
    const A = this._glbAtlas;
    const root = gltf.scene || (gltf.scenes && gltf.scenes[0]);
    if (!root) { A.status = "missing"; return; }

    const fiberTex = this.getFiberTexture();
    const muscleMats = {};
    Object.keys(this.MUSCLE_ZH).forEach(k => { muscleMats[k] = []; });
    const boneMats = [], tendonMats = [], headMats = [];
    const rigid = {};
    const bonesRaw = {};
    let hasSkinned = false;
    let totalMeshes = 0;

    // 1. Inspect hierarchy, clone independent PBR materials per muscle group, attach medical striation bump!
    root.traverse(obj => {
      if (obj.name && obj.name.startsWith("seg_")) {
        rigid[obj.name] = obj;
      }
      if (obj.isBone) {
        bonesRaw[obj.name] = obj;
      }
      if (obj.isMesh) {
        totalMeshes++;
        if (obj.isSkinnedMesh) {
          hasSkinned = true;
          obj.frustumCulled = false; // Prevent frustum popping when driven live by IK!
        }
        obj.castShadow = true;
        obj.receiveShadow = true;

        const origArr = Array.isArray(obj.material) ? obj.material : [obj.material];
        const newArr = origArr.map(origMat => {
          const matName = (origMat && origMat.name) ? origMat.name : obj.name;
          let tag = this.classifyGLBMaterial(matName);
          if (tag === "__other") tag = this.classifyGLBMaterial(obj.name);

          const m = new THREE.MeshStandardMaterial({
            name: matName,
            color: (origMat && origMat.color) ? origMat.color.clone() : new THREE.Color(0x9b5a5c),
            map: (origMat && origMat.map) ? origMat.map : null,
            normalMap: (origMat && origMat.normalMap) ? origMat.normalMap : null,
            roughnessMap: (origMat && origMat.roughnessMap) ? origMat.roughnessMap : null,
            roughness: tag.startsWith("__") ? 0.56 : 0.44,
            metalness: 0.04,
            skinning: !!obj.isSkinnedMesh
          });
          // Apply high-definition procedural myofibril bump if the GLB lacks its own normal map
          if (!tag.startsWith("__") && !m.normalMap) {
            m.bumpMap = fiberTex;
            m.bumpScale = 0.0055;
          }
          if (tag === "__bone") { m.color.setHex(0xe3dac9); m.roughness = 0.62; boneMats.push(m); }
          else if (tag === "__tendon") { m.color.setHex(0xdce5ee); m.roughness = 0.42; tendonMats.push(m); }
          else if (tag === "__head") { m.color.setHex(0xcbc2b8); m.roughness = 0.58; headMats.push(m); }
          else if (muscleMats[tag]) { muscleMats[tag].push(m); }
          else { tendonMats.push(m); }
          return m;
        });
        obj.material = Array.isArray(obj.material) ? newArr : newArr[0];
      }
    });

    // 2. Detect Rig Mode: SkinnedMesh (Mixamo/Humanoid) vs Rigid11 Articulated Segments
    const hasRigid11 = !!(rigid.seg_chest && rigid.seg_pelvis && rigid.seg_thigh_L && rigid.seg_uarm_L);
    let mode = hasSkinned ? "skinned" : (hasRigid11 ? "rigid11" : "static");
    const bones = {};
    const bind = {};

    if (mode === "skinned") {
      // Normalize height to 1.79m if needed before capturing bind pose!
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      const h = box.max.y - box.min.y;
      if (h > 0.05 && (h < 1.45 || h > 2.15)) {
        const sc = 1.79 / h;
        root.scale.multiplyScalar(sc);
        root.updateMatrixWorld(true);
      }

      // Fuzzy-match standard Mixamo / Blender / Humanoid bone names
      const boneList = Object.values(bonesRaw);
      const findBone = (rx) => boneList.find(b => rx.test(b.name.replace(/^mixamorig[:_]?/i, "").replace(/^DEF[-_]/i, "")));
      bones.hips     = findBone(/^hips?$|^pelvis$|^root$/i);
      bones.spine    = findBone(/^spine$/i);
      bones.spine1   = findBone(/^spine[_]?0?1$|^chest$/i);
      bones.spine2   = findBone(/^spine[_]?0?2$|^upper_?chest$/i);
      bones.neck     = findBone(/^neck$/i);
      bones.head     = findBone(/^head$/i);
      bones.upLegL   = findBone(/^left[_]?up[_]?leg$|^thigh[\._]?l$|^up_?leg[\._]?l$/i);
      bones.legL     = findBone(/^left[_]?leg$|^shin[\._]?l$|^calf[\._]?l$|^lower_?leg[\._]?l$/i);
      bones.footL    = findBone(/^left[_]?foot$|^foot[\._]?l$/i);
      bones.upLegR   = findBone(/^right[_]?up[_]?leg$|^thigh[\._]?r$|^up_?leg[\._]?r$/i);
      bones.legR     = findBone(/^right[_]?leg$|^shin[\._]?r$|^calf[\._]?r$|^lower_?leg[\._]?r$/i);
      bones.footR    = findBone(/^right[_]?foot$|^foot[\._]?r$/i);
      bones.armL     = findBone(/^left[_]?arm$|^upper_?arm[\._]?l$/i);
      bones.foreArmL = findBone(/^left[_]?fore_?arm$|^lower_?arm[\._]?l$|^forearm[\._]?l$/i);
      bones.handL    = findBone(/^left[_]?hand$|^hand[\._]?l$/i);
      bones.armR     = findBone(/^right[_]?arm$|^upper_?arm[\._]?r$/i);
      bones.foreArmR = findBone(/^right[_]?fore_?arm$|^lower_?arm[\._]?r$|^forearm[\._]?r$/i);
      bones.handR    = findBone(/^right[_]?hand$|^hand[\._]?r$/i);

      // Capture exact coordinate-convention-independent bind pose matrices!
      root.updateMatrixWorld(true);
      const captureLimbBind = (key, childBone, fallbackDir) => {
        const b = bones[key];
        if (!b) return;
        const p0 = new THREE.Vector3(); b.getWorldPosition(p0);
        const dir = fallbackDir.clone();
        if (childBone) {
          const p1 = new THREE.Vector3(); childBone.getWorldPosition(p1);
          const d = p1.sub(p0);
          if (d.lengthSq() > 1e-5) dir.copy(d).normalize();
        }
        const qW = new THREE.Quaternion(); b.getWorldQuaternion(qW);
        const bindBasis = this.makeOrthonormalBasis(dir, new THREE.Vector3(0, 0, 1));
        bind[key] = {
          restLocalQ: b.quaternion.clone(),
          restWorldQ: qW,
          bindBasisInv: bindBasis.clone().transpose()
        };
      };

      captureLimbBind("hips",     bones.spine || bones.spine2, new THREE.Vector3(0, 1, 0));
      captureLimbBind("spine",    bones.spine1 || bones.spine2, new THREE.Vector3(0, 1, 0));
      captureLimbBind("spine1",   bones.spine2 || bones.neck, new THREE.Vector3(0, 1, 0));
      captureLimbBind("spine2",   bones.neck || bones.head, new THREE.Vector3(0, 1, 0));
      captureLimbBind("neck",     bones.head, new THREE.Vector3(0, 1, 0));
      captureLimbBind("head",     null, new THREE.Vector3(0, 1, 0));
      captureLimbBind("upLegL",   bones.legL, new THREE.Vector3(0, -1, 0));
      captureLimbBind("legL",     bones.footL, new THREE.Vector3(0, -1, 0));
      captureLimbBind("footL",    null, new THREE.Vector3(0, 0, 1));
      captureLimbBind("upLegR",   bones.legR, new THREE.Vector3(0, -1, 0));
      captureLimbBind("legR",     bones.footR, new THREE.Vector3(0, -1, 0));
      captureLimbBind("footR",    null, new THREE.Vector3(0, 0, 1));
      captureLimbBind("armL",     bones.foreArmL, new THREE.Vector3(1, 0, 0));
      captureLimbBind("foreArmL", bones.handL, new THREE.Vector3(1, 0, 0));
      captureLimbBind("handL",    null, new THREE.Vector3(1, 0, 0));
      captureLimbBind("armR",     bones.foreArmR, new THREE.Vector3(-1, 0, 0));
      captureLimbBind("foreArmR", bones.handR, new THREE.Vector3(-1, 0, 0));
      captureLimbBind("handR",    null, new THREE.Vector3(-1, 0, 0));

      if (!bones.hips || !bones.upLegL || !bones.armL) {
        mode = hasRigid11 ? "rigid11" : "static";
      }
    }

    const matchedMuscles = Object.keys(muscleMats).filter(k => muscleMats[k].length > 0);
    const missingMuscles = Object.keys(muscleMats).filter(k => muscleMats[k].length === 0);

    A.status = "ready";
    A.mode = mode;
    A.root = root;
    A.muscleMats = muscleMats;
    A.boneMats = boneMats;
    A.tendonMats = tendonMats;
    A.headMats = headMats;
    A.bones = bones;
    A.bind = bind;
    A.rigid = rigid;
    A.report = { mode, boneCount: Object.values(bones).filter(Boolean).length, matchedMuscles, missingMuscles, totalMeshes };

    console.info(
      `[APEX BioRig3D v6.0] Loaded Z-Anatomy Medical Atlas GLB (${mode}) | Meshes: ${totalMeshes} | Bones: ${A.report.boneCount} | Muscles: ${matchedMuscles.length}/14`,
      missingMuscles.length ? { missingMuscles } : "ALL 14 MUSCLES MATCHED!"
    );
  },

  // Orthonormal Right-Handed Matrix4 Basis (+Y = limb axis, +Z = anterior, +X = Y x Z)
  makeOrthonormalBasis(yVec, fwdHint) {
    const yAx = yVec.clone();
    if (yAx.lengthSq() < 1e-6) yAx.set(0, 1, 0); else yAx.normalize();
    const zAx = fwdHint.clone().addScaledVector(yAx, -fwdHint.dot(yAx));
    if (zAx.lengthSq() < 1e-4) {
      const alt = Math.abs(yAx.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      zAx.copy(alt).addScaledVector(yAx, -alt.dot(yAx));
    }
    zAx.normalize();
    const xAx = new THREE.Vector3().crossVectors(yAx, zAx).normalize();
    return new THREE.Matrix4().makeBasis(xAx, yAx, zAx);
  },

  // Drive any SkinnedMesh bone to exact target world direction & anterior plane (Coordinate-Convention Independent!)
  orientSkinnedBone(key, targetDir, targetFwd) {
    const A = this._glbAtlas;
    const b = A.bones[key];
    const info = A.bind[key];
    if (!b || !info || !b.parent) return;

    const tgtBasis = this.makeOrthonormalBasis(targetDir, targetFwd);
    const deltaMat = new THREE.Matrix4().multiplyMatrices(tgtBasis, info.bindBasisInv);
    const deltaQ = new THREE.Quaternion().setFromRotationMatrix(deltaMat);
    const desiredWorldQ = deltaQ.multiply(info.restWorldQ);

    const parentWorldQ = new THREE.Quaternion();
    b.parent.getWorldQuaternion(parentWorldQ);
    b.quaternion.copy(parentWorldQ.conjugate()).multiply(desiredWorldQ);
    b.updateMatrixWorld(true);
  },

  applyPoseToAtlasGLB(pose) {
    const A = this._glbAtlas;
    if (A.status !== "ready" || !A.root) return;
    const {
      rig, style, pelvis, chest, torsoUp, orthoFwd, torsoQuat,
      shL, shR, hipL, hipR, kneeL, kneeR, elbL, elbR, handL, handR, footL, footR,
      kneeFwdL, kneeFwdR, armFwdL, armFwdR
    } = pose;

    if (A.mode === "skinned") {
      // Reset root & orient torso spine chain
      A.root.position.set(0, 0, 0);
      A.root.quaternion.identity();
      A.root.updateMatrixWorld(true);

      this.orientSkinnedBone("hips",   torsoUp, orthoFwd);
      if (A.bones.spine)  this.orientSkinnedBone("spine",  torsoUp, orthoFwd);
      if (A.bones.spine1) this.orientSkinnedBone("spine1", torsoUp, orthoFwd);
      if (A.bones.spine2) this.orientSkinnedBone("spine2", torsoUp, orthoFwd);
      if (A.bones.neck)   this.orientSkinnedBone("neck",   torsoUp, orthoFwd);
      if (A.bones.head)   this.orientSkinnedBone("head",   torsoUp, orthoFwd);

      // Snap hips bone exact world position onto IK pelvis!
      if (A.bones.hips) {
        const hipsW = new THREE.Vector3();
        A.bones.hips.getWorldPosition(hipsW);
        A.root.position.add(pelvis.clone().sub(hipsW));
        A.root.updateMatrixWorld(true);
      }

      // Legs (parent -> child strict order!)
      this.orientSkinnedBone("upLegL", kneeL.clone().sub(hipL),  kneeFwdL);
      this.orientSkinnedBone("legL",   footL.clone().sub(kneeL), kneeFwdL);
      this.orientSkinnedBone("upLegR", kneeR.clone().sub(hipR),  kneeFwdR);
      this.orientSkinnedBone("legR",   footR.clone().sub(kneeR), kneeFwdR);

      // Universal Anatomical Foot Orientation Solver (v6.7 — ZERO twisted / sky-pointing ankles!)
      // Neutral ankle keeps sole perpendicular to shin; flat-surface lock applies ONLY when planted
      // on floor/bench/box/pedal AND within physiological ankle ROM [52°, 135°]!
      const orientAnatomicalFoot = (boneKey, footPt, kneePt, kFwd, onHorizontalSurface) => {
        if (!A.bones[boneKey]) return;
        const shinUp = kneePt.clone().sub(footPt);
        if (shinUp.lengthSq() < 1e-5) shinUp.set(0, 1, 0); else shinUp.normalize();
        const perpFwd = kFwd.clone().addScaledVector(shinUp, -kFwd.dot(shinUp));
        if (perpFwd.lengthSq() < 1e-4) {
          const alt = Math.abs(shinUp.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
          perpFwd.copy(alt).addScaledVector(shinUp, -alt.dot(shinUp));
        }
        perpFwd.normalize();

        if (onHorizontalSurface && shinUp.y > 0.45) {
          const horiz = new THREE.Vector3(perpFwd.x, 0, perpFwd.z);
          if (horiz.lengthSq() > 1e-4) {
            horiz.normalize();
            const dot = this.clamp(horiz.dot(shinUp), -1, 1);
            const angDeg = Math.acos(dot) * 180 / Math.PI;
            if (angDeg >= 52 && angDeg <= 135) {
              this.orientSkinnedBone(boneKey, horiz, new THREE.Vector3(0, 1, 0));
              return;
            }
          }
        }
        // Neutral 90° anatomical ankle (toes perpendicular to shin, dorsum facing shinUp)
        this.orientSkinnedBone(boneKey, perpFwd, shinUp);
      };

      const flatFootL = (footL.y < 0.16 && rig !== "pushup" && rig !== "lizard" && rig !== "hip_mobility" && rig !== "recovery" && rig !== "reverse_squat" && rig !== "stretch" && rig !== "kickback" && !(rig === "crunch" && style === "plank"))
        || rig === "ext_rotation" || rig === "calf" || rig === "bike"
        || (rig === "atg_split" && (style === "poliquin" || style === "atg" || style === "bulgarian"))
        || (rig === "plyo" && (style === "drop_jump" || style === "box_jump"));
      const flatFootR = (footR.y < 0.16 && rig !== "pushup" && rig !== "lizard" && rig !== "hip_mobility" && rig !== "recovery" && rig !== "reverse_squat" && rig !== "stretch" && rig !== "kickback" && !(rig === "crunch" && style === "plank"))
        || rig === "ext_rotation" || rig === "calf" || rig === "bike"
        || (rig === "plyo" && (style === "drop_jump" || style === "box_jump"));

      orientAnatomicalFoot("footL", footL, kneeL, kneeFwdL, flatFootL);
      orientAnatomicalFoot("footR", footR, kneeR, kneeFwdR, flatFootR);

      // Arms (parent -> child strict order!)
      this.orientSkinnedBone("armL",     elbL.clone().sub(shL),   armFwdL);
      this.orientSkinnedBone("foreArmL", handL.clone().sub(elbL), armFwdL);
      this.orientSkinnedBone("armR",     elbR.clone().sub(shR),   armFwdR);
      this.orientSkinnedBone("foreArmR", handR.clone().sub(elbR), armFwdR);

      // Closed-Chain Fixed-Hand Anchor Lock (v6.7):
      // On pullup / hangboard / rings / dips / pushup / hanging_leg_raise, lock live GLB palms directly
      // onto the fixed bar / edge / rings / box so shorter GLB arms never float 3-4cm off the apparatus!
      const isClosedHandAnchor = (
        rig === "pullup" || rig === "hanging_leg_raise" || rig === "dips" || rig === "rings" || rig === "pushup"
        || (rig === "hangboard" && style !== "block" && style !== "density40")
      );
      if (isClosedHandAnchor && A.bones.handL && A.bones.handR && A.bones.foreArmL && A.bones.foreArmR) {
        const wL = new THREE.Vector3(), wR = new THREE.Vector3(), eL = new THREE.Vector3(), eR = new THREE.Vector3();
        A.bones.handL.getWorldPosition(wL); A.bones.handR.getWorldPosition(wR);
        A.bones.foreArmL.getWorldPosition(eL); A.bones.foreArmR.getWorldPosition(eR);
        const dL = wL.clone().sub(eL); if (dL.lengthSq() > 1e-5) dL.normalize();
        const dR = wR.clone().sub(eR); if (dR.lengthSq() > 1e-5) dR.normalize();
        const livePalmMid = wL.addScaledVector(dL, 0.052).add(wR.addScaledVector(dR, 0.052)).multiplyScalar(0.5);
        const targetHandMid = handL.clone().add(handR).multiplyScalar(0.5);
        const shift = targetHandMid.sub(livePalmMid);
        shift.x = this.clamp(shift.x, -0.08, 0.08);
        shift.y = this.clamp(shift.y, -0.10, 0.10);
        shift.z = this.clamp(shift.z, -0.10, 0.10);
        A.root.position.add(shift);
        A.root.updateMatrixWorld(true);
      } else {
        // Floor-contact leveling on standing rigs (eliminates 3cm hover above floor!)
        const minTargetFootY = Math.min(footL.y, footR.y);
        if (minTargetFootY < 0.12 && A.bones.footL && A.bones.footR && Math.abs(torsoUp.y) > 0.55) {
          const fLw = new THREE.Vector3(), fRw = new THREE.Vector3();
          A.bones.footL.getWorldPosition(fLw);
          A.bones.footR.getWorldPosition(fRw);
          const targetAnkY = minTargetFootY + 0.048;
          const curMinAnkY = Math.min(fLw.y, fRw.y);
          const corrY = this.clamp(targetAnkY - curMinAnkY, -0.09, 0.09);
          A.root.position.y += corrY;
          A.root.updateMatrixWorld(true);
        }
      }
    } else if (A.mode === "rigid11") {
      // Zero-Mixamo 11-Segment Articulated Medical GLB (local meshes built relative to pivot!)
      const R = A.rigid;
      A.root.position.set(0, 0, 0);
      A.root.quaternion.identity();
      const setGrp = (seg, pos, quat) => { if (seg) { seg.position.copy(pos); seg.quaternion.copy(quat); } };
      const setSegLimb = (seg, p1, p2, fwdHint) => {
        if (!seg) return;
        const d = p2.clone().sub(p1);
        if (d.lengthSq() < 1e-5) return;
        // Bind segments in Z-Anatomy hang straight DOWN (0,-1,0) with anterior +Z -> align (0,-1,0)->d!
        const yUp = d.clone().negate().normalize();
        const basis = this.makeOrthonormalBasis(yUp, fwdHint);
        seg.position.copy(p1);
        seg.quaternion.setFromRotationMatrix(basis);
      };
      setGrp(R.seg_pelvis, pelvis, torsoQuat);
      setGrp(R.seg_core,   pelvis, torsoQuat);
      setGrp(R.seg_chest,  chest,  torsoQuat);
      setGrp(R.seg_head,   chest.clone().addScaledVector(torsoUp, 0.10), torsoQuat);
      setSegLimb(R.seg_thigh_L, hipL, kneeL, kneeFwdL);
      setSegLimb(R.seg_thigh_R, hipR, kneeR, kneeFwdR);
      setSegLimb(R.seg_shin_L,  kneeL, footL, kneeFwdL);
      setSegLimb(R.seg_shin_R,  kneeR, footR, kneeFwdR);
      setSegLimb(R.seg_uarm_L,  shL, elbL, armFwdL);
      setSegLimb(R.seg_uarm_R,  shR, elbR, armFwdR);
      setSegLimb(R.seg_farm_L,  elbL, handL, armFwdL);
      setSegLimb(R.seg_farm_R,  elbR, handR, armFwdR);
      const rHdL = handL.clone().sub(elbL); if (rHdL.lengthSq() < 1e-4) rHdL.set(0,-1,0); else rHdL.normalize();
      const rHdR = handR.clone().sub(elbR); if (rHdR.lengthSq() < 1e-4) rHdR.set(0,-1,0); else rHdR.normalize();
      if (R.seg_hand_L) setSegLimb(R.seg_hand_L, handL, handL.clone().add(rHdL), armFwdL);
      if (R.seg_hand_R) setSegLimb(R.seg_hand_R, handR, handR.clone().add(rHdR), armFwdR);
      if (R.seg_foot_L) { R.seg_foot_L.position.set(footL.x, Math.max(0.032, footL.y), footL.z); R.seg_foot_L.quaternion.copy(this.mannequin.joints.footL.quaternion); }
      if (R.seg_foot_R) { R.seg_foot_R.position.set(footR.x, Math.max(0.032, footR.y), footR.z); R.seg_foot_R.quaternion.copy(this.mannequin.joints.footR.quaternion); }
    } else {
      // Static GLB fallback: keep aligned at pelvis & torso orientation
      A.root.position.set(pelvis.x, Math.max(0, pelvis.y - 0.94), pelvis.z);
      A.root.quaternion.copy(torsoQuat);
    }
  },

  updateGLBMuscleColors(prim, sec, tendon, pulseAmt) {
    const A = this._glbAtlas;
    if (A.status !== "ready") return;
    // Medical Atlas Palette: desaturated fibrous anatomical rose for resting muscles,
    // razor-sharp crimson / amber / collagen-emerald for active muscles (preserving striations!)
    Object.entries(A.muscleMats).forEach(([k, arr]) => {
      arr.forEach(mat => {
        if (tendon.includes(k)) {
          mat.color.setHex(0x10b981); mat.emissive.setHex(0x065f46);
          mat.emissiveIntensity = 0.45 + pulseAmt * 0.48;
          if (mat.bumpMap) mat.bumpScale = 0.0095;
        } else if (prim.includes(k)) {
          mat.color.setHex(0xdc2626); mat.emissive.setHex(0x881313);
          mat.emissiveIntensity = 0.30 + pulseAmt * 0.55;
          if (mat.bumpMap) mat.bumpScale = 0.0110;
        } else if (sec.includes(k)) {
          mat.color.setHex(0xf59e0b); mat.emissive.setHex(0x78350f);
          mat.emissiveIntensity = 0.18 + pulseAmt * 0.28;
          if (mat.bumpMap) mat.bumpScale = 0.0075;
        } else {
          mat.color.setHex(k === "patellar" ? 0xd8e2ec : 0x8e6b6d);
          mat.emissive.setHex(0x000000); mat.emissiveIntensity = 0;
          if (mat.bumpMap) mat.bumpScale = 0.0042;
        }
      });
    });
  },

  syncActiveBodyVisibility() {
    const A = this._glbAtlas;
    const useGLB = (this.bodyTheme === "atlas" && A.status === "ready" && A.root);
    if (A.root) A.root.visible = !!useGLB;
    if (this.mannequin && this.mannequin.root) this.mannequin.root.visible = !useGLB;
    const bBtn = document.getElementById("bio3dThemeBtn");
    if (bBtn) {
      if (this.bodyTheme === "atlas") {
        bBtn.textContent = useGLB
          ? t("🧬 医疗解剖(GLB)", "🧬 Atlas GLB")
          : t("🧬 医疗解剖风", "🧬 Medical Atlas");
        bBtn.className = "btn btn-sm " + (useGLB ? "btn-primary" : "btn-amber");
      } else if (this.bodyTheme === "human") {
        bBtn.textContent = t("🧍 拟真人体", "🧍 Human");
        bBtn.className = "btn btn-sm";
      } else {
        bBtn.textContent = t("🗿 暗夜雕塑", "🗿 Slate");
        bBtn.className = "btn btn-sm";
      }
    }
  },

  // ---------- Procedural Multi-Ring Anatomical Loft Surface Generator (Three.js r128 Safe!) ----------
  // Each ring: { y, rx, rzF, rzB, xOff?, zOff? }; modFn(th, y, ringIdx) sculpts grooves/ridges!
  makeLoftGeo(rings, segs = 24, modFn = null, capEnds = true) {
    const pos = [], uvs = [], idx = [];
    const stride = segs + 1;
    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      const y = r.y, rx = r.rx;
      const rzF = r.rzF !== undefined ? r.rzF : (r.rz !== undefined ? r.rz : rx);
      const rzB = r.rzB !== undefined ? r.rzB : (r.rz !== undefined ? r.rz : rx);
      const xOff = r.xOff || 0, zOff = r.zOff || 0;
      const vCoord = i / Math.max(1, rings.length - 1);
      for (let j = 0; j <= segs; j++) {
        const u = j / segs;
        const th = u * Math.PI * 2;
        const s = Math.sin(th), c = Math.cos(th); // +X = lateral, +Z = anterior, -Z = posterior
        const rz = c >= 0 ? rzF : rzB;
        const mul = modFn ? modFn(th, y, i) : 1.0;
        pos.push(xOff + rx * s * mul, y, zOff + rz * c * mul);
        uvs.push(u, vCoord);
      }
    }
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < segs; j++) {
        const a = i * stride + j;
        const b = (i + 1) * stride + j;
        const c = (i + 1) * stride + (j + 1);
        const d = i * stride + (j + 1);
        idx.push(a, d, b, b, d, c);
      }
    }
    if (capEnds && rings.length >= 2) {
      const r0 = rings[0], rN = rings[rings.length - 1];
      const botC = pos.length / 3;
      pos.push(r0.xOff || 0, r0.y, r0.zOff || 0); uvs.push(0.5, 0);
      for (let j = 0; j < segs; j++) idx.push(botC, j + 1, j);
      const topC = pos.length / 3;
      const baseN = (rings.length - 1) * stride;
      pos.push(rN.xOff || 0, rN.y, rN.zOff || 0); uvs.push(0.5, 1);
      for (let j = 0; j < segs; j++) idx.push(topC, baseN + j, baseN + j + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  },

  // Sculpted organic muscle belly (teardrop/spindle/fan — NOT raw spheres!)
  makeMuscleBelly(rx, ry, rz, segs = 16, shapeFn = null) {
    const geo = new THREE.SphereGeometry(1.0, segs, Math.max(10, Math.round(segs * 0.75)));
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (shapeFn) {
        const out = shapeFn(x, y, z);
        x = out[0]; y = out[1]; z = out[2];
      }
      p.setXYZ(i, x * rx, y * ry, z * rz);
    }
    p.needsUpdate = true;
    geo.computeVertexNormals();
    return geo;
  },

  // Legacy helper kept for any fallback usage
  makeTaperGeo(rBot, rMid, rTop, segs = 16) {
    const pts = [
      new THREE.Vector2(0.001, 0),
      new THREE.Vector2(rBot, 0.06),
      new THREE.Vector2(rMid * 0.94, 0.35),
      new THREE.Vector2(rMid, 0.58),
      new THREE.Vector2(rTop * 0.95, 0.85),
      new THREE.Vector2(rTop, 0.96),
      new THREE.Vector2(0.001, 1.0)
    ];
    return new THREE.LatheGeometry(pts, segs);
  },

  // Orient a 0..1 +Y unit prop (ropes/cables/axes) from P1 -> P2
  placeLimb(mesh, p1, p2, scaleXZ = 1.0) {
    const d = p2.clone().sub(p1);
    const len = Math.max(0.02, d.length());
    mesh.position.copy(p1);
    mesh.scale.set(scaleXZ, len, scaleXZ);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  },

  // Exact Right-Handed Anatomical Limb Placement (Guarantees +Z ALWAYS faces true Anterior, ZERO 180° flips!)
  placeOrientedLimb(mesh, p1, p2, fwdHint, scaleXZ = 1.0) {
    const d = p2.clone().sub(p1);
    const len = Math.max(0.02, d.length());
    const yAx = d.multiplyScalar(1 / len);
    const zAx = fwdHint.clone().addScaledVector(yAx, -fwdHint.dot(yAx));
    if (zAx.lengthSq() < 1e-4) {
      const alt = Math.abs(yAx.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      zAx.copy(alt).addScaledVector(yAx, -alt.dot(yAx));
    }
    zAx.normalize();
    const xAx = new THREE.Vector3().crossVectors(yAx, zAx).normalize();
    const mat4 = new THREE.Matrix4().makeBasis(xAx, yAx, zAx);
    mesh.position.copy(p1);
    mesh.scale.set(scaleXZ, len, scaleXZ);
    mesh.quaternion.setFromRotationMatrix(mat4);
  },

  // ---------- Build High-Detail Sculpted Anatomical 3D Human Mannequin (PRO v5.9.8) ----------
  buildMannequin() {
    const root = new THREE.Group();
    const isHuman = this.bodyTheme !== "slate";
    const fiberTex = this.getFiberTexture();

    const baseSkinHex = isHuman ? 0xc89678 : 0x7688a1;
    const baseMuscHex = isHuman ? 0xc28f71 : 0x8092ab;

    const mats = {
      skin: new THREE.MeshStandardMaterial({ color: baseSkinHex, roughness: isHuman ? 0.56 : 0.48, metalness: isHuman ? 0.04 : 0.12 }),
      hair: new THREE.MeshStandardMaterial({ color: isHuman ? 0x1b202b : 0x263245, roughness: 0.78, metalness: 0.05 }),
      shorts: new THREE.MeshStandardMaterial({ color: 0x182130, roughness: 0.72, metalness: 0.08 }),
      trim: new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.35, roughness: 0.35 }),
      shoe: new THREE.MeshStandardMaterial({ color: 0x1a2232, roughness: 0.58, metalness: 0.12 }),
      sole: new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.48, metalness: 0.05 })
    };

    // Independent anatomical muscle materials with procedural myofibril bump texture!
    const mMats = {};
    Object.keys(this.MUSCLE_ZH).forEach(k => {
      mMats[k] = new THREE.MeshStandardMaterial({
        color: baseMuscHex,
        roughness: isHuman ? 0.50 : 0.45,
        metalness: isHuman ? 0.05 : 0.10,
        bumpMap: fiberTex,
        bumpScale: 0.0022,
        emissive: 0x000000,
        emissiveIntensity: 0
      });
    });

    const mk = (geo, mat, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = shadow;
      m.receiveShadow = shadow;
      return m;
    };

    // =========================================================================
    // 1. SCULPTED PELVIS, ATHLETIC COMPRESSION SHORTS & GLUTEUS MAXIMUS/MEDIUS
    // =========================================================================
    const pelvisGrp = new THREE.Group();
    const pelLoft = this.makeLoftGeo([
      { y: -0.105, rx: 0.088, rzF: 0.066, rzB: 0.072, zOff: -0.005 },
      { y: -0.072, rx: 0.148, rzF: 0.094, rzB: 0.106, zOff: -0.006 },
      { y: -0.018, rx: 0.156, rzF: 0.098, rzB: 0.110, zOff: -0.005 },
      { y:  0.042, rx: 0.146, rzF: 0.092, rzB: 0.096, zOff: -0.003 },
      { y:  0.082, rx: 0.132, rzF: 0.086, rzB: 0.084, zOff: -0.002 }
    ], 24, (th) => {
      const c = Math.cos(th);
      return c < -0.78 ? 1 - 0.085 * Math.pow((-c - 0.78) / 0.22, 2) : 1.0; // gluteal cleft
    });
    pelvisGrp.add(mk(pelLoft, mats.shorts));

    // Athletic waistband stripe
    const band = mk(this.makeLoftGeo([
      { y: 0.056, rx: 0.144, rzF: 0.092, rzB: 0.092, zOff: -0.002 },
      { y: 0.082, rx: 0.135, rzF: 0.088, rzB: 0.086, zOff: -0.002 }
    ], 24, null, false), mats.trim, false);
    pelvisGrp.add(band);

    // Sculpted Gluteus Maximus & Gluteus Medius (anatomical teardrop contours!)
    const gluteGeo = this.makeMuscleBelly(0.082, 0.092, 0.072, 16, (x, y, z) => {
      const lowerFull = y < 0 ? 1 + (-y) * 0.14 : 1 - y * 0.12;
      const flatFront = z > 0 ? z * 0.45 : z;
      return [x * lowerFull, y, flatFront];
    });
    [-1, 1].forEach(s => {
      const g = mk(gluteGeo, mMats.glutes);
      g.position.set(s * 0.070, -0.025, -0.058);
      g.rotation.set(0.14, s * 0.22, -s * 0.10);
      pelvisGrp.add(g);
      // Gluteus medius upper-lateral flare
      const gm = mk(this.makeMuscleBelly(0.048, 0.058, 0.055, 12), mMats.glutes);
      gm.position.set(s * 0.125, 0.015, -0.022);
      gm.rotation.set(0, s * 0.35, s * 0.18);
      pelvisGrp.add(gm);
    });
    root.add(pelvisGrp);

    // =========================================================================
    // 2. SCULPTED WAIST, 6-PACK ABS, OBLIQUES, SERRATUS & LUMBAR ERECTORS (0..1 +Y)
    // =========================================================================
    const coreMesh = new THREE.Group();
    const waistLoft = this.makeLoftGeo([
      { y: 0.00, rx: 0.132, rzF: 0.088, rzB: 0.084, zOff: -0.002 },
      { y: 0.22, rx: 0.122, rzF: 0.086, rzB: 0.080, zOff:  0.003 }, // athletic waist taper
      { y: 0.52, rx: 0.132, rzF: 0.094, rzB: 0.086, zOff:  0.002 }, // obliques / costal margin
      { y: 0.82, rx: 0.152, rzF: 0.102, rzB: 0.094, zOff:  0.000 }, // blends seamlessly into ribcage
      { y: 1.00, rx: 0.148, rzF: 0.094, rzB: 0.090, zOff:  0.000 }
    ], 24, (th, y) => {
      const c = Math.cos(th);
      let m = 1.0;
      if (c > 0.82) m -= 0.055 * Math.pow((c - 0.82) / 0.18, 2); // linea alba midline
      if (c < -0.75) m -= 0.095 * Math.pow((-c - 0.75) / 0.25, 2); // lumbar spinal furrow
      return m;
    });
    coreMesh.add(mk(waistLoft, mats.skin));

    // Sculpted 6-Pack Rectus Abdominis + Lower Abs (3 pairs + V-taper lower)
    const abPadGeo = this.makeMuscleBelly(0.036, 0.092, 0.022, 12, (x, y, z) => [x * (1 - 0.15 * y * y), y, z > 0 ? z : z * 0.35]);
    [0.68, 0.47, 0.27].forEach((ay, row) => {
      [-1, 1].forEach(s => {
        const pad = mk(abPadGeo, mMats.abs);
        pad.position.set(s * (0.036 - row * 0.003), ay, 0.086 - row * 0.002);
        pad.scale.set(1.0 - row * 0.06, row === 2 ? 1.25 : 0.96, 1.0);
        coreMesh.add(pad);
      });
    });
    // External Obliques (athletic side flanks framing the V-line)
    const obGeo = this.makeMuscleBelly(0.044, 0.28, 0.058, 12, (x, y, z) => [x, y, z * (1 - 0.25 * Math.abs(y))]);
    [-1, 1].forEach(s => {
      const ob = mk(obGeo, mMats.abs);
      ob.position.set(s * 0.106, 0.40, 0.022);
      ob.rotation.set(0.06, s * 0.22, -s * 0.12);
      coreMesh.add(ob);
      // Twin Lumbar Erector Spinae columns flanking the lower spine!
      const er = mk(this.makeMuscleBelly(0.034, 0.36, 0.028, 12), mMats.back);
      er.position.set(s * 0.044, 0.44, -0.072);
      coreMesh.add(er);
    });
    root.add(coreMesh);

    // =========================================================================
    // 3. SCULPTED RIBCAGE, PECS, CLAVICLES, 3-HEAD DELTS, TRAPS & LATS
    // =========================================================================
    const chestGrp = new THREE.Group();
    const ribLoft = this.makeLoftGeo([
      { y: -0.21, rx: 0.130, rzF: 0.090, rzB: 0.086, zOff: -0.003 },
      { y: -0.14, rx: 0.148, rzF: 0.100, rzB: 0.096, zOff: -0.001 },
      { y: -0.06, rx: 0.174, rzF: 0.112, rzB: 0.104, zOff:  0.002 },
      { y:  0.015,rx: 0.194, rzF: 0.114, rzB: 0.104, zOff:  0.003 },
      { y:  0.068,rx: 0.172, rzF: 0.092, rzB: 0.092, zOff: -0.002 },
      { y:  0.105,rx: 0.082, rzF: 0.064, rzB: 0.070, zOff: -0.006 },
      { y:  0.122,rx: 0.048, rzF: 0.048, rzB: 0.050, zOff: -0.007 }
    ], 28, (th, y) => {
      const c = Math.cos(th), s = Math.abs(Math.sin(th));
      let m = 1.0;
      if (c > 0.72 && y > -0.14 && y < 0.06) m -= 0.065 * Math.pow((c - 0.72) / 0.28, 2); // sternal furrow
      if (c < -0.72) m -= 0.095 * Math.pow((-c - 0.72) / 0.28, 2); // thoracic spinal furrow
      if (c < -0.20 && s > 0.28) m += 0.035 * Math.sin(s * Math.PI);
      return m;
    });
    chestGrp.add(mk(ribLoft, mats.skin));

    // Twin Clavicles (collarbone shelf)
    [-1, 1].forEach(s => {
      const clav = mk(this.makeMuscleBelly(0.082, 0.014, 0.016, 10), mats.skin);
      clav.position.set(s * 0.092, 0.078, 0.074);
      clav.rotation.set(0.08, -s * 0.28, s * 0.10);
      chestGrp.add(clav);
    });

    // Sculpted Fan-Shaped Pectoralis Major (Upper Clavicular + Lower Sternal heads!)
    const pecMainGeo = this.makeMuscleBelly(0.092, 0.074, 0.044, 16, (x, y, z) => {
      const shelf = y < -0.25 ? 1 - (-y - 0.25) * 0.35 : 1.0;
      const zMod = z > 0 ? z * (0.92 + (y < 0 ? 0.22 : -0.08)) : z * 0.35;
      return [x * shelf, y, zMod];
    });
    const pecUpGeo = this.makeMuscleBelly(0.076, 0.036, 0.028, 12);
    [-1, 1].forEach(s => {
      const pLow = mk(pecMainGeo, mMats.chest);
      pLow.position.set(s * 0.082, -0.008, 0.088);
      pLow.rotation.set(0.10, s * 0.22, -s * 0.08);
      chestGrp.add(pLow);
      const pUp = mk(pecUpGeo, mMats.chest);
      pUp.position.set(s * 0.086, 0.044, 0.080);
      pUp.rotation.set(-0.24, s * 0.26, s * 0.14);
      chestGrp.add(pUp);
    });

    // Sculpted V-Taper Latissimus Dorsi wings + Mid-Back Rhomboids
    const latGeo = this.makeMuscleBelly(0.082, 0.138, 0.048, 16, (x, y, z) => {
      const vTaper = 0.72 + (y + 1) * 0.26; // wider at top under axilla, tapers into waist!
      return [x * vTaper, y, z < 0 ? z : z * 0.45];
    });
    [-1, 1].forEach(s => {
      const lat = mk(latGeo, mMats.back);
      lat.position.set(s * 0.118, -0.085, -0.056);
      lat.rotation.set(0.08, -s * 0.42, -s * 0.18);
      chestGrp.add(lat);
      const rhomb = mk(this.makeMuscleBelly(0.062, 0.072, 0.032, 12), mMats.back);
      rhomb.position.set(s * 0.066, 0.005, -0.088);
      rhomb.rotation.set(0, -s * 0.18, s * 0.12);
      chestGrp.add(rhomb);
    });

    // Sculpted Upper/Mid/Lower Trapezius Diamond Yoke
    const trapUpperGeo = this.makeMuscleBelly(0.076, 0.058, 0.052, 14, (x, y, z) => {
      const slope = 1 - y * 0.35;
      return [x * slope, y, z];
    });
    [-1, 1].forEach(s => {
      const tu = mk(trapUpperGeo, mMats.traps);
      tu.position.set(s * 0.078, 0.092, -0.026);
      tu.rotation.set(-0.14, -s * 0.16, -s * 0.42);
      chestGrp.add(tu);
    });
    const trapMidLow = mk(this.makeMuscleBelly(0.074, 0.115, 0.028, 14, (x, y, z) => {
      const diam = y < 0 ? 1 + y * 0.65 : 1 - y * 0.25;
      return [x * diam, y, z];
    }), mMats.traps);
    trapMidLow.position.set(0, 0.005, -0.095);
    chestGrp.add(trapMidLow);

    // Sculpted 3-Head Deltoids (Anterior, Lateral, Posterior caps!)
    const deltHeadGeo = this.makeMuscleBelly(0.044, 0.078, 0.042, 14, (x, y, z) => {
      const teardrop = y < 0 ? 1 + y * 0.48 : 1 - y * 0.18;
      return [x * teardrop, y, z * teardrop];
    });
    [-1, 1].forEach(s => {
      const dMid = mk(deltHeadGeo, mMats.delts);
      dMid.position.set(s * 0.208, 0.036, 0.0);
      dMid.rotation.set(0, 0, s * 0.14);
      const dAnt = mk(deltHeadGeo, mMats.delts);
      dAnt.position.set(s * 0.184, 0.038, 0.042);
      dAnt.scale.set(0.86, 0.92, 0.86);
      dAnt.rotation.set(0.18, s * 0.35, s * 0.18);
      const dPost = mk(deltHeadGeo, mMats.traps); // Rear delt highlights with traps/rear-delts!
      dPost.position.set(s * 0.182, 0.036, -0.042);
      dPost.scale.set(0.86, 0.90, 0.86);
      dPost.rotation.set(-0.18, -s * 0.35, s * 0.16);
      chestGrp.add(dMid, dAnt, dPost);
    });
    root.add(chestGrp);

    // =========================================================================
    // 4. REALISTIC SCULPTED HUMAN HEAD, NECK, JAW, EARS, NOSE & HAIR (NO VISOR!)
    // =========================================================================
    const headGrp = new THREE.Group();
    const neckLoft = this.makeLoftGeo([
      { y: -0.015, rx: 0.062, rzF: 0.056, rzB: 0.062, zOff: -0.006 },
      { y:  0.042, rx: 0.052, rzF: 0.052, rzB: 0.056, zOff: -0.004 },
      { y:  0.095, rx: 0.050, rzF: 0.052, rzB: 0.058, zOff: -0.002 }
    ], 18);
    headGrp.add(mk(neckLoft, mats.skin));
    // Twin Sternocleidomastoid (SCM) athletic neck tendons
    [-1, 1].forEach(s => {
      const scm = mk(this.makeMuscleBelly(0.014, 0.058, 0.014, 10), mats.skin);
      scm.position.set(s * 0.032, 0.042, 0.032);
      scm.rotation.set(0.32, 0, s * 0.36);
      headGrp.add(scm);
    });
    // Sculpted Human Head (Chin -> Jaw -> Cheekbones -> Brow -> Cranium)
    const headLoft = this.makeLoftGeo([
      { y: 0.072, rx: 0.022, rzF: 0.032, rzB: 0.018, zOff:  0.024 },
      { y: 0.096, rx: 0.054, rzF: 0.076, rzB: 0.048, zOff:  0.016 },
      { y: 0.126, rx: 0.068, rzF: 0.090, rzB: 0.072, zOff:  0.008 },
      { y: 0.158, rx: 0.076, rzF: 0.094, rzB: 0.092, zOff:  0.004 },
      { y: 0.192, rx: 0.079, rzF: 0.095, rzB: 0.098, zOff:  0.000 },
      { y: 0.230, rx: 0.071, rzF: 0.086, rzB: 0.090, zOff: -0.004 },
      { y: 0.258, rx: 0.042, rzF: 0.050, rzB: 0.054, zOff: -0.006 },
      { y: 0.268, rx: 0.004, rzF: 0.004, rzB: 0.004, zOff: -0.006 }
    ], 24, (th, y) => {
      const c = Math.cos(th);
      let m = 1.0;
      if (c > 0.62) {
        if (y > 0.164 && y < 0.184) m -= 0.045 * ((c - 0.62) / 0.38); // orbital eye-socket recess
        if (y >= 0.184 && y < 0.202) m += 0.036 * ((c - 0.62) / 0.38); // masculine brow ridge
      }
      return m;
    });
    headGrp.add(mk(headLoft, mats.skin));
    // Sculpted Nose Bridge
    const nose = mk(this.makeMuscleBelly(0.012, 0.024, 0.018, 10, (x, y, z) => [x * (1 - y * 0.35), y, z]), mats.skin, false);
    nose.position.set(0, 0.156, 0.098);
    nose.rotation.x = -0.22;
    headGrp.add(nose);
    // Sculpted Ears
    [-1, 1].forEach(s => {
      const ear = mk(this.makeMuscleBelly(0.010, 0.025, 0.016, 10), mats.skin, false);
      ear.position.set(s * 0.078, 0.162, 0.002);
      ear.rotation.y = s * 0.24;
      headGrp.add(ear);
    });
    // Sculpted Short Athletic Hair Cap (clean silhouette, zero robot vibe!)
    const hairLoft = this.makeLoftGeo([
      { y: 0.162, rx: 0.076, rzF: 0.012, rzB: 0.096, zOff: -0.004 },
      { y: 0.200, rx: 0.083, rzF: 0.092, rzB: 0.103, zOff: -0.004 },
      { y: 0.236, rx: 0.076, rzF: 0.092, rzB: 0.095, zOff: -0.005 },
      { y: 0.264, rx: 0.048, rzF: 0.056, rzB: 0.060, zOff: -0.006 },
      { y: 0.275, rx: 0.005, rzF: 0.005, rzB: 0.005, zOff: -0.006 }
    ], 22, (th, y) => (Math.cos(th) > 0.35 && y < 0.208 ? 0.92 : 1.0));
    headGrp.add(mk(hairLoft, mats.hair));
    root.add(headGrp);

    // =========================================================================
    // 5. ANATOMICALLY SCULPTED LIMBS (0..1 +Y, +Z = ANTERIOR, side = +1 L / -1 R)
    // Note: in placeOrientedLimb for downward leg, local +X points medially for L (+1), laterally for R (-1)!
    // =========================================================================
    const mkThigh = (side) => {
      const g = new THREE.Group();
      // Base anatomical thigh core
      const base = mk(this.makeLoftGeo([
        { y: 0.00, rx: 0.080, rzF: 0.084, rzB: 0.086 },
        { y: 0.28, rx: 0.082, rzF: 0.086, rzB: 0.082 },
        { y: 0.65, rx: 0.068, rzF: 0.070, rzB: 0.066 },
        { y: 0.94, rx: 0.052, rzF: 0.054, rzB: 0.052 },
        { y: 1.00, rx: 0.048, rzF: 0.048, rzB: 0.048 }
      ], 18), mats.skin);
      g.add(base);
      // Seamless upper athletic compression shorts leg sleeve (y = 0..0.34)
      const legShort = mk(this.makeLoftGeo([
        { y: -0.02, rx: 0.086, rzF: 0.090, rzB: 0.092 },
        { y:  0.18, rx: 0.087, rzF: 0.091, rzB: 0.089 },
        { y:  0.34, rx: 0.082, rzF: 0.085, rzB: 0.082 }
      ], 18, null, false), mats.shorts);
      g.add(legShort);

      // QUADS (+Z anterior): Rectus Femoris + Vastus Lateralis sweep + VMO Teardrop!
      const rf = mk(this.makeMuscleBelly(0.036, 0.36, 0.038, 14), mMats.quads);
      rf.position.set(0, 0.50, 0.058);
      const vl = mk(this.makeMuscleBelly(0.044, 0.34, 0.048, 14, (x, y, z) => [x * (1 - 0.25 * y), y, z]), mMats.quads);
      vl.position.set(-side * 0.044, 0.48, 0.032); // lateral sweep
      const vmo = mk(this.makeMuscleBelly(0.036, 0.17, 0.038, 12), mMats.quads);
      vmo.position.set(side * 0.036, 0.76, 0.044); // medial VMO teardrop above inner knee!
      g.add(rf, vl, vmo);

      // HAMSTRINGS (-Z posterior): Biceps Femoris (lateral) + Semitendinosus (medial)
      const hLat = mk(this.makeMuscleBelly(0.038, 0.34, 0.042, 14), mMats.hamstrings);
      hLat.position.set(-side * 0.028, 0.48, -0.048);
      const hMed = mk(this.makeMuscleBelly(0.038, 0.33, 0.042, 14), mMats.hamstrings);
      hMed.position.set(side * 0.028, 0.46, -0.050);
      g.add(hLat, hMed);

      // PATELLA (Kneecap seated cleanly on distal anterior thigh)
      const patCap = mk(this.makeMuscleBelly(0.028, 0.064, 0.020, 12), mMats.patellar, false);
      patCap.position.set(0, 0.94, 0.052);
      g.add(patCap);
      return g;
    };

    const mkShin = (side) => {
      const g = new THREE.Group();
      const base = mk(this.makeLoftGeo([
        { y: 0.00, rx: 0.048, rzF: 0.052, rzB: 0.050 },
        { y: 0.24, rx: 0.052, rzF: 0.052, rzB: 0.060 },
        { y: 0.56, rx: 0.042, rzF: 0.044, rzB: 0.048 },
        { y: 0.88, rx: 0.031, rzF: 0.034, rzB: 0.034 },
        { y: 1.00, rx: 0.030, rzF: 0.032, rzB: 0.032 }
      ], 16), mats.skin);
      g.add(base);

      // GASTROCNEMIUS (Twin Diamond Heads: Medial head lower, Lateral head higher!) + SOLEUS + ACHILLES (-Z)
      const gMed = mk(this.makeMuscleBelly(0.032, 0.21, 0.036, 12), mMats.calves);
      gMed.position.set(side * 0.020, 0.33, -0.038);
      const gLat = mk(this.makeMuscleBelly(0.030, 0.19, 0.034, 12), mMats.calves);
      gLat.position.set(-side * 0.022, 0.28, -0.036);
      const sol = mk(this.makeMuscleBelly(0.034, 0.22, 0.030, 12), mMats.calves);
      sol.position.set(0, 0.52, -0.030);
      const ach = mk(this.makeMuscleBelly(0.013, 0.24, 0.016, 10), mMats.calves);
      ach.position.set(0, 0.78, -0.028);
      g.add(gMed, gLat, sol, ach);

      // PATELLAR TENDON BAND (proximal anterior shin -> tibial tuberosity, zero overhang at 90° flexion!)
      const patBand = mk(this.makeMuscleBelly(0.018, 0.095, 0.014, 10), mMats.patellar, false);
      patBand.position.set(0, 0.085, 0.050);
      // TIBIALIS ANTERIOR (+Z anterior-lateral to tibial crest!)
      const tib = mk(this.makeMuscleBelly(0.022, 0.34, 0.024, 12), mMats.tibialis);
      tib.position.set(-side * 0.018, 0.44, 0.036);
      g.add(patBand, tib);
      return g;
    };

    const mkUpperArm = (side) => {
      const g = new THREE.Group();
      const base = mk(this.makeLoftGeo([
        { y: 0.00, rx: 0.048, rzF: 0.050, rzB: 0.050 },
        { y: 0.48, rx: 0.048, rzF: 0.052, rzB: 0.052 },
        { y: 0.92, rx: 0.038, rzF: 0.040, rzB: 0.040 },
        { y: 1.00, rx: 0.036, rzF: 0.038, rzB: 0.038 }
      ], 16), mats.skin);
      g.add(base);

      // BICEPS BRACHII (+Z anterior) + BRACHIALIS
      const bic = mk(this.makeMuscleBelly(0.036, 0.34, 0.036, 14, (x, y, z) => [x, y, z * (1 + 0.18 * Math.cos(y * Math.PI * 0.5))]), mMats.biceps);
      bic.position.set(0, 0.52, 0.032);
      const brach = mk(this.makeMuscleBelly(0.022, 0.24, 0.024, 10), mMats.biceps);
      brach.position.set(-side * 0.030, 0.64, 0.014);
      g.add(bic, brach);

      // TRICEPS HORSESHOE (-Z posterior: Long Head medial + Lateral Head outer)
      const triLong = mk(this.makeMuscleBelly(0.030, 0.33, 0.034, 12), mMats.triceps);
      triLong.position.set(side * 0.016, 0.44, -0.032);
      const triLat = mk(this.makeMuscleBelly(0.028, 0.28, 0.032, 12), mMats.triceps);
      triLat.position.set(-side * 0.022, 0.40, -0.028);
      g.add(triLong, triLat);
      return g;
    };

    const mkForearm = (side) => {
      const g = new THREE.Group();
      // Elliptical sculpted forearm wide at proximal brachioradialis, tapering to oval wrist!
      const base = mk(this.makeLoftGeo([
        { y: 0.00, rx: 0.038, rzF: 0.040, rzB: 0.038 },
        { y: 0.24, rx: 0.045, rzF: 0.044, rzB: 0.042 },
        { y: 0.58, rx: 0.034, rzF: 0.033, rzB: 0.032 },
        { y: 0.92, rx: 0.027, rzF: 0.022, rzB: 0.022 }, // anatomical flat-oval wrist
        { y: 1.00, rx: 0.026, rzF: 0.020, rzB: 0.020 }
      ], 16), mMats.forearms);
      g.add(base);
      // Brachioradialis radial flare + Flexor belly
      const br = mk(this.makeMuscleBelly(0.024, 0.30, 0.026, 12), mMats.forearms);
      br.position.set(-side * 0.022, 0.28, 0.022);
      g.add(br);
      return g;
    };

    // Sculpted Athletic Hand (Centered on grip axis y=0 so barbells/handles sit cleanly in palm!)
    const mkHand = (side) => {
      const g = new THREE.Group();
      const wrist = mk(this.makeMuscleBelly(0.026, 0.022, 0.018, 10), mMats.forearms);
      wrist.position.set(0, -0.024, 0.0);
      const palm = mk(this.makeMuscleBelly(0.036, 0.042, 0.016, 12), mMats.forearms);
      palm.position.set(0, 0.004, 0.002);
      const fingers = mk(this.makeMuscleBelly(0.033, 0.034, 0.015, 12), mMats.forearms);
      fingers.position.set(0, 0.040, 0.015);
      fingers.rotation.x = 0.52; // natural athletic grip curl around bar/hold!
      const thumb = mk(this.makeMuscleBelly(0.012, 0.026, 0.012, 10), mMats.forearms);
      thumb.position.set(-side * 0.034, 0.016, 0.016);
      thumb.rotation.set(0.42, 0, side * 0.52);
      g.add(wrist, palm, fingers, thumb);
      return g;
    };

    // Sculpted Contoured Athletic Training Shoe / Foot (Heel at z=-0.06, Toe at z=+0.16!)
    const mkFoot = (side) => {
      const g = new THREE.Group();
      // Main contoured shoe upper
      const upper = mk(this.makeMuscleBelly(0.048, 0.034, 0.116, 16, (x, y, z) => {
        const toeTaper = z > 0.2 ? 1 - (z - 0.2) * 0.34 : (z < -0.3 ? 0.80 : 1.0);
        const flatBot = y < -0.15 ? -0.15 + (y + 0.15) * 0.35 : y * (z > 0.15 ? 0.72 : 1.0);
        return [x * toeTaper, flatBot, z];
      }), mats.shoe);
      upper.position.set(0, 0.008, 0.048);
      // Midsole white/cyan athletic trim
      const midsole = mk(this.makeMuscleBelly(0.049, 0.012, 0.118, 14, (x, y, z) => [x * (z > 0.2 ? 1 - (z - 0.2) * 0.32 : 0.88), y, z]), mats.sole, false);
      midsole.position.set(0, -0.018, 0.048);
      g.add(upper, midsole);
      return g;
    };

    const thighL = mkThigh(1), thighR = mkThigh(-1);
    const shinL = mkShin(1), shinR = mkShin(-1);
    const uArmL = mkUpperArm(1), uArmR = mkUpperArm(-1);
    const fArmL = mkForearm(1), fArmR = mkForearm(-1);
    root.add(thighL, thighR, shinL, shinR, uArmL, uArmR, fArmL, fArmR);

    // Seamless Skin-Matched Joint Blends + Sculpted Hands & Contoured Training Shoes
    const kneeSph = new THREE.SphereGeometry(0.049, 14, 12);
    const elbSph = new THREE.SphereGeometry(0.039, 14, 12);

    const joints = {
      kneeL: mk(kneeSph, mats.skin), kneeR: mk(kneeSph, mats.skin),
      elbL: mk(elbSph, mats.skin),   elbR: mk(elbSph, mats.skin),
      handL: mkHand(1),              handR: mkHand(-1),
      footL: mkFoot(1),              footR: mkFoot(-1)
    };
    Object.values(joints).forEach(j => root.add(j));

    return {
      root, mats, mMats, pelvisGrp, coreMesh, chestGrp, headGrp,
      thighL, thighR, shinL, shinR, uArmL, uArmR, fArmL, fArmR, joints
    };
  },

  // ---------- Build 3D Gym & Climbing Props Pool ----------
  buildProps() {
    const grp = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.28, metalness: 0.85 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.65 });
    const padMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.72, metalness: 0.05 });
    const bluePlate = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.42, metalness: 0.2 });
    const amberMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4, metalness: 0.25 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.78, metalness: 0.05 });
    const cableMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.65 });

    const mk = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; return m; };

    // 1. Olympic Barbell
    const barbell = new THREE.Group();
    const shaft = mk(new THREE.CylinderGeometry(0.015, 0.015, 2.05, 14), steel);
    shaft.rotation.z = Math.PI / 2;
    barbell.add(shaft);
    [-0.78, 0.78].forEach(x => {
      const p1 = mk(new THREE.CylinderGeometry(0.22, 0.22, 0.048, 24), darkSteel); p1.rotation.z = Math.PI / 2; p1.position.x = x;
      const rim = mk(new THREE.TorusGeometry(0.19, 0.012, 8, 24), bluePlate); rim.rotation.y = Math.PI / 2; rim.position.x = x + (x > 0 ? 0.025 : -0.025);
      const p2 = mk(new THREE.CylinderGeometry(0.20, 0.20, 0.036, 24), bluePlate); p2.rotation.z = Math.PI / 2; p2.position.x = x + (x > 0 ? 0.05 : -0.05);
      barbell.add(p1, rim, p2);
    });
    grp.add(barbell);

    // 2. Pair of Dumbbells
    const mkDB = () => {
      const d = new THREE.Group();
      const h = mk(new THREE.CylinderGeometry(0.015, 0.015, 0.20, 10), steel); h.rotation.z = Math.PI / 2;
      const w1 = mk(new THREE.CylinderGeometry(0.058, 0.058, 0.048, 6), darkSteel); w1.rotation.z = Math.PI / 2; w1.position.x = -0.092;
      const w2 = mk(new THREE.CylinderGeometry(0.058, 0.058, 0.048, 6), darkSteel); w2.rotation.z = Math.PI / 2; w2.position.x = 0.092;
      const r1 = mk(new THREE.CylinderGeometry(0.040, 0.040, 0.052, 6), amberMat); r1.rotation.z = Math.PI / 2; r1.position.x = -0.092;
      const r2 = mk(new THREE.CylinderGeometry(0.040, 0.040, 0.052, 6), amberMat); r2.rotation.z = Math.PI / 2; r2.position.x = 0.092;
      d.add(h, w1, w2, r1, r2);
      return d;
    };
    const dbL = mkDB(), dbR = mkDB();
    grp.add(dbL, dbR);

    // 3. Weight Bench (flat / incline pivot)
    const bench = new THREE.Group();
    const bLeg1 = mk(new THREE.BoxGeometry(0.06, 0.42, 0.06), darkSteel); bLeg1.position.set(0, 0.21, 0.42);
    const bLeg2 = mk(new THREE.BoxGeometry(0.06, 0.42, 0.06), darkSteel); bLeg2.position.set(0, 0.21, -0.42);
    const bSeat = mk(new THREE.BoxGeometry(0.32, 0.07, 0.42), padMat); bSeat.position.set(0, 0.44, 0.24);
    const bBackPivot = new THREE.Group(); bBackPivot.position.set(0, 0.44, 0.02);
    const bBack = mk(new THREE.BoxGeometry(0.30, 0.07, 0.72), padMat); bBack.position.set(0, 0, -0.36);
    bBackPivot.add(bBack);
    bench.add(bLeg1, bLeg2, bSeat, bBackPivot);
    bench.userData.backPivot = bBackPivot;
    grp.add(bench);

    // 4. Pull-up Rack
    const pullupRig = new THREE.Group();
    const pBar = mk(new THREE.CylinderGeometry(0.02, 0.02, 1.35, 14), steel); pBar.rotation.z = Math.PI / 2; pBar.position.set(0, 2.26, 0);
    const pPostL = mk(new THREE.BoxGeometry(0.07, 2.32, 0.07), darkSteel); pPostL.position.set(0.68, 1.16, 0);
    const pPostR = mk(new THREE.BoxGeometry(0.07, 2.32, 0.07), darkSteel); pPostR.position.set(-0.68, 1.16, 0);
    const pBeltPlate = mk(new THREE.CylinderGeometry(0.16, 0.16, 0.04, 20), amberMat);
    pBeltPlate.rotation.x = Math.PI / 2;
    pullupRig.add(pBar, pPostL, pPostR, pBeltPlate);
    pullupRig.userData.beltPlate = pBeltPlate;
    grp.add(pullupRig);

    // 5. Dip Parallel Bars
    const dipBars = new THREE.Group();
    [-0.31, 0.31].forEach(x => {
      const rail = mk(new THREE.CylinderGeometry(0.022, 0.022, 0.95, 12), steel); rail.rotation.x = Math.PI / 2; rail.position.set(x, 1.18, 0);
      const legF = mk(new THREE.BoxGeometry(0.055, 1.18, 0.055), darkSteel); legF.position.set(x, 0.59, 0.42);
      const legB = mk(new THREE.BoxGeometry(0.055, 1.18, 0.055), darkSteel); legB.position.set(x, 0.59, -0.42);
      dipBars.add(rail, legF, legB);
    });
    grp.add(dipBars);

    // 6. Dynamic Cables (2 lines updated every frame)
    const cableGrp = new THREE.Group();
    const cLineL = mk(new THREE.CylinderGeometry(0.008, 0.008, 1, 8), cableMat);
    const cLineR = mk(new THREE.CylinderGeometry(0.008, 0.008, 1, 8), cableMat);
    const cPostL = mk(new THREE.BoxGeometry(0.09, 2.2, 0.09), darkSteel); cPostL.position.set(1.1, 1.1, 0);
    const cPostR = mk(new THREE.BoxGeometry(0.09, 2.2, 0.09), darkSteel); cPostR.position.set(-1.1, 1.1, 0);
    cableGrp.add(cLineL, cLineR, cPostL, cPostR);
    cableGrp.userData = { cLineL, cLineR, cPostL, cPostR };
    grp.add(cableGrp);

    // 7. Plyo Box + Impact Ring
    const plyoBox = new THREE.Group();
    const box = mk(new THREE.BoxGeometry(0.62, 0.32, 0.52), darkSteel); box.position.set(0, 0.16, 0);
    const boxTop = mk(new THREE.BoxGeometry(0.64, 0.03, 0.54), bluePlate); boxTop.position.set(0, 0.32, 0);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.25, 28),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.7 })
    );
    ring.rotation.x = -Math.PI / 2; ring.position.set(0, 0.015, 0.55);
    plyoBox.add(box, boxTop, ring);
    plyoBox.userData.ring = ring;
    grp.add(plyoBox);

    // 8. ATG Slant Board + Reverse Sled
    const slantBoard = new THREE.Group();
    const wedge = mk(new THREE.BoxGeometry(0.46, 0.10, 0.36), darkSteel);
    wedge.rotation.x = -0.32; wedge.position.set(0, 0.05, 0.36);
    const sled = mk(new THREE.BoxGeometry(0.55, 0.08, 0.65), darkSteel); sled.position.set(0, 0.04, 1.05);
    const sledPlate = mk(new THREE.CylinderGeometry(0.20, 0.20, 0.08, 20), bluePlate); sledPlate.position.set(0, 0.12, 1.05);
    const sledRope = mk(new THREE.CylinderGeometry(0.012, 0.012, 1, 8), amberMat);
    slantBoard.add(wedge, sled, sledPlate, sledRope);
    slantBoard.userData = { wedge, sled, sledPlate, sledRope };
    grp.add(slantBoard);

    // 9. 20mm Wooden Hangboard Rig (with optional weight belt plate!)
    const hangboard = new THREE.Group();
    const hbFrameL = mk(new THREE.BoxGeometry(0.07, 2.36, 0.07), darkSteel); hbFrameL.position.set(0.62, 1.18, 0.12);
    const hbFrameR = mk(new THREE.BoxGeometry(0.07, 2.36, 0.07), darkSteel); hbFrameR.position.set(-0.62, 1.18, 0.12);
    const hbBoard = mk(new THREE.BoxGeometry(0.76, 0.22, 0.06), woodMat); hbBoard.position.set(0, 2.22, 0.12);
    const hbEdge = mk(new THREE.BoxGeometry(0.62, 0.032, 0.035), amberMat); hbEdge.position.set(0, 2.15, 0.16);
    const beltPlate = mk(new THREE.CylinderGeometry(0.16, 0.16, 0.04, 20), bluePlate); beltPlate.rotation.x = Math.PI / 2;
    hangboard.add(hbFrameL, hbFrameR, hbBoard, hbEdge, beltPlate);
    hangboard.userData = { hbBoard, hbEdge, beltPlate };
    grp.add(hangboard);

    // 10. 25° Overhanging 3D Bouldering Wall with Holds (Auto-Ghosting Glass when camera orbits behind!)
    const boulderWall = new THREE.Group();
    const wallPanelMat = new THREE.MeshStandardMaterial({ color: 0x162235, roughness: 0.85, transparent: true, opacity: 0.88 });
    const wallPanel = mk(new THREE.BoxGeometry(1.9, 2.6, 0.10), wallPanelMat);
    wallPanel.position.set(0, 1.25, 0.42);
    wallPanel.rotation.x = -0.34; // 20° overhang toward climber!
    boulderWall.add(wallPanel);
    boulderWall.userData = { wallPanel, wallPanelMat };
    const addHold = (x, y, z, col, sx, sy, sz) => {
      const m = mk(new THREE.DodecahedronGeometry(0.065, 1), new THREE.MeshStandardMaterial({ color: col, roughness: 0.6 }));
      m.position.set(x, y, z); m.scale.set(sx, sy, sz); boulderWall.add(m);
    };
    addHold(0.28, 2.02, 0.06, 0xf59e0b, 1.6, 0.8, 0.9);  // Amber Sloper (target reach!)
    addHold(-0.26, 1.62, 0.22, 0xa855f7, 1.2, 0.55, 0.7);// Purple Crimp (lock-off hand)
    addHold(0.22, 1.56, 0.24, 0x38bdf8, 1.0, 0.5, 0.7);  // Cyan Sidepull
    addHold(-0.24, 0.52, 0.58, 0x10b981, 0.9, 0.5, 0.8); // Green Foothold R
    addHold(0.26, 0.72, 0.52, 0x10b981, 0.9, 0.5, 0.8);  // Green Foothold L
    grp.add(boulderWall);

    // 11. Leg Extension / Patellar 65° Protractor Machine
    const legMachine = new THREE.Group();
    const lmSeat = mk(new THREE.BoxGeometry(0.44, 0.08, 0.48), padMat); lmSeat.position.set(0, 0.68, 0.02);
    const lmBack = mk(new THREE.BoxGeometry(0.42, 0.56, 0.08), padMat); lmBack.position.set(0, 0.98, -0.22);
    const lmBase = mk(new THREE.BoxGeometry(0.10, 0.68, 0.12), darkSteel); lmBase.position.set(0, 0.34, 0.0);
    const lmRoller = mk(new THREE.CylinderGeometry(0.055, 0.055, 0.50, 14), amberMat); lmRoller.rotation.z = Math.PI / 2;
    // Glowing 60°-70° Green Sector on side of knee!
    const sectorGeo = new THREE.CircleGeometry(0.38, 16, -70 * Math.PI / 180, 12 * Math.PI / 180);
    const sector = new THREE.Mesh(sectorGeo, new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide, transparent: true, opacity: 0.6 }));
    sector.rotation.y = Math.PI / 2;
    sector.position.set(0.24, 0.74, 0.32);
    legMachine.add(lmSeat, lmBack, lmBase, lmRoller, sector);
    legMachine.userData = { lmRoller, sector };
    grp.add(legMachine);

    // 12. Concept2 Rowing Ergometer
    const c2Rower = new THREE.Group();
    const rail = mk(new THREE.BoxGeometry(0.10, 0.07, 1.85), steel); rail.position.set(0, 0.34, 0.08);
    const wheel = mk(new THREE.CylinderGeometry(0.24, 0.24, 0.12, 20), darkSteel); wheel.rotation.z = Math.PI / 2; wheel.position.set(0, 0.54, 0.96);
    const wheelRim = mk(new THREE.TorusGeometry(0.22, 0.015, 8, 24), cableMat); wheelRim.rotation.y = Math.PI / 2; wheelRim.position.set(0.065, 0.54, 0.96);
    const c2Seat = mk(new THREE.BoxGeometry(0.28, 0.06, 0.22), padMat); c2Seat.position.set(0, 0.40, -0.2);
    const c2Chain = mk(new THREE.CylinderGeometry(0.008, 0.008, 1, 8), steel);
    const c2Handle = mk(new THREE.CylinderGeometry(0.014, 0.014, 0.44, 10), amberMat); c2Handle.rotation.z = Math.PI / 2;
    c2Rower.add(rail, wheel, wheelRim, c2Seat, c2Chain, c2Handle);
    c2Rower.userData = { wheel, c2Seat, c2Chain, c2Handle };
    grp.add(c2Rower);

    // 13. Stationary Bike
    const bike = new THREE.Group();
    const bkWheel = mk(new THREE.CylinderGeometry(0.26, 0.26, 0.08, 20), darkSteel); bkWheel.rotation.z = Math.PI / 2; bkWheel.position.set(0, 0.38, 0.48);
    const bkRim = mk(new THREE.TorusGeometry(0.24, 0.016, 8, 24), cableMat); bkRim.rotation.y = Math.PI / 2; bkRim.position.set(0.045, 0.38, 0.48);
    const bkPost = mk(new THREE.BoxGeometry(0.06, 0.82, 0.06), darkSteel); bkPost.position.set(0, 0.41, -0.25);
    const bkSaddle = mk(new THREE.BoxGeometry(0.18, 0.06, 0.26), padMat); bkSaddle.position.set(0, 0.84, -0.25);
    const bkBarPost = mk(new THREE.BoxGeometry(0.06, 0.96, 0.06), darkSteel); bkBarPost.position.set(0, 0.48, 0.42);
    const bkBar = mk(new THREE.CylinderGeometry(0.018, 0.018, 0.46, 10), steel); bkBar.rotation.z = Math.PI / 2; bkBar.position.set(0, 0.98, 0.38);
    bike.add(bkWheel, bkRim, bkPost, bkSaddle, bkBarPost, bkBar);
    grp.add(bike);

    // 14. Gymnastic Rings & Recovery Aura
    const rings = new THREE.Group();
    [-0.30, 0.30].forEach(x => {
      const strap = mk(new THREE.BoxGeometry(0.025, 1.3, 0.01), darkSteel); strap.position.set(x, 1.95, 0);
      const r = mk(new THREE.TorusGeometry(0.095, 0.018, 10, 22), woodMat); r.position.set(x, 1.24, 0);
      rings.add(strap, r);
    });
    grp.add(rings);

    const recoveryAura = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const rr = new THREE.Mesh(
        new THREE.RingGeometry(0.45 + i * 0.28, 0.49 + i * 0.28, 36),
        new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide, transparent: true, opacity: 0.45 - i * 0.1 })
      );
      rr.rotation.x = -Math.PI / 2; rr.position.y = 0.02;
      recoveryAura.add(rr);
    }
    grp.add(recoveryAura);

    // 15. Medicine Ball + Rebound Wall (Upper-Body Osteogenic PAP / Slam!)
    const medball = new THREE.Group();
    const mbSphere = mk(new THREE.SphereGeometry(0.122, 22, 18), new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.52, metalness: 0.1 }));
    const mbBand1 = mk(new THREE.TorusGeometry(0.123, 0.009, 8, 28), darkSteel);
    const mbBand2 = mk(new THREE.TorusGeometry(0.123, 0.009, 8, 28), darkSteel); mbBand2.rotation.y = Math.PI / 2;
    medball.add(mbSphere, mbBand1, mbBand2);
    grp.add(medball);

    const reboundWall = new THREE.Group();
    const rwPanelMat = new THREE.MeshStandardMaterial({ color: 0x162235, roughness: 0.85, transparent: true, opacity: 0.86 });
    const rwPanel = mk(new THREE.BoxGeometry(1.6, 2.2, 0.06), rwPanelMat);
    rwPanel.position.set(0, 1.1, 1.25);
    const rwRing = new THREE.Mesh(
      new THREE.RingGeometry(0.16, 0.24, 28),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
    );
    rwRing.position.set(0, 1.32, 1.21);
    reboundWall.add(rwPanel, rwRing);
    reboundWall.userData = { rwPanel, rwPanelMat, rwRing };
    grp.add(reboundWall);

    // 16. Portable Wooden Finger Block + Anchor Strap (Overcoming Isometric)
    const fingerBlock = new THREE.Group();
    const fbWood = mk(new THREE.BoxGeometry(0.14, 0.055, 0.055), woodMat);
    const fbStrap = mk(new THREE.CylinderGeometry(0.011, 0.011, 1, 8), amberMat);
    const fbPlate = mk(new THREE.BoxGeometry(0.50, 0.025, 0.26), darkSteel); fbPlate.position.set(0, 0.012, 0.14);
    fingerBlock.add(fbWood, fbStrap, fbPlate);
    fingerBlock.userData = { fbWood, fbStrap };
    grp.add(fingerBlock);

    return {
      grp, barbell, dbL, dbR, bench, pullupRig, dipBars, cableGrp, plyoBox,
      slantBoard, hangboard, boulderWall, legMachine, c2Rower, bike, rings, recoveryAura,
      medball, reboundWall, fingerBlock
    };
  },

  hideAllProps() {
    if (!this.props) return;
    Object.entries(this.props).forEach(([k, v]) => { if (k !== "grp") v.visible = false; });
    const cg = this.props.cableGrp.userData;
    cg.cPostL.visible = true; cg.cPostR.visible = true;
    cg.cLineL.visible = true; cg.cLineR.visible = true;
    cg.liveLinks = null;
    this.props.bench.position.set(0, 0, 0);
    this.props.bench.rotation.set(0, 0, 0);
    this.props.bench.userData.backPivot.rotation.set(0, 0, 0);
    this.props.plyoBox.position.set(0, 0, 0);
    this.props.plyoBox.scale.set(1, 1, 1);
    this.props.plyoBox.userData.ring.visible = false;
    this.props.rings.position.set(0, 0, 0);
    this.props.legMachine.position.set(0, 0, 0);
    this.props.legMachine.userData.lmRoller.visible = true;
    this.props.legMachine.userData.sector.visible = false;
    this.props.slantBoard.position.set(0, 0, 0);
    this.props.pullupRig.userData.beltPlate.visible = false;
    this.props.hangboard.position.set(0, 0, 0);
    this.props.hangboard.userData.beltPlate.visible = false;
    this.props.dbL.position.set(0, 0, 0); this.props.dbL.rotation.set(0, 0, 0); this.props.dbL.scale.set(1, 1, 1);
    this.props.dbR.position.set(0, 0, 0); this.props.dbR.rotation.set(0, 0, 0); this.props.dbR.scale.set(1, 1, 1);
    this.props.barbell.position.set(0, 0, 0); this.props.barbell.rotation.set(0, 0, 0);
    this.props.reboundWall.position.set(0, 0, 0);
    this.props.reboundWall.rotation.set(0, 0, 0);
    this.props.reboundWall.scale.set(1, 1, 1);
    this.props.reboundWall.userData.rwRing.visible = false;
    this.props.recoveryAura.position.set(0, 0, 0);
  },


  buildKinematics() {
    const grp = new THREE.Group();
    const mkGlowMat = (hex, op = 0.92) => new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: op, side: THREE.DoubleSide, depthTest: false });

    // Primary Moving Joint Pulsing Rings (Cyan)
    const jMat1 = mkGlowMat(0x38bdf8, 0.92), jMat2 = mkGlowMat(0x38bdf8, 0.92);
    const kJoint1 = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.014, 10, 28), jMat1);
    const kJoint2 = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.014, 10, 28), jMat2);
    kJoint1.renderOrder = 20; kJoint2.renderOrder = 20;

    // Locked / Fixed Anchor Rings (Emerald)
    const lMat1 = mkGlowMat(0x10b981, 0.95), lMat2 = mkGlowMat(0x10b981, 0.95);
    const kLock1 = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.012, 10, 24), lMat1);
    const kLock2 = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.012, 10, 24), lMat2);
    kLock1.renderOrder = 20; kLock2.renderOrder = 20;

    // Golden Rotation Axis Rod
    const axMat = mkGlowMat(0xfbbf24, 0.88);
    const kAxis = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 1, 10), axMat);
    kAxis.renderOrder = 18;

    // Axial Spin Indicator Ring + Arrowhead (wraps right around rotation axis!)
    const spMat = mkGlowMat(0xf59e0b, 0.95);
    const kSpinGrp = new THREE.Group();
    const kSpinRing = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.011, 8, 24, Math.PI * 1.35), spMat);
    const kSpinHead = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.062, 10), spMat);
    kSpinHead.position.set(Math.cos(Math.PI * 1.35) * 0.095, Math.sin(Math.PI * 1.35) * 0.095, 0);
    kSpinHead.rotation.z = Math.PI * 1.35;
    kSpinRing.renderOrder = 21; kSpinHead.renderOrder = 21;
    kSpinGrp.add(kSpinRing, kSpinHead);

    // 3D Motion Trajectory Path (25 pre-allocated vertices, zero GC!)
    const maxPts = 25;
    const pathPos = new Float32Array(maxPts * 3);
    const pathGeo = new THREE.BufferGeometry();
    pathGeo.setAttribute("position", new THREE.BufferAttribute(pathPos, 3));
    const pathMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.92, depthTest: false });
    const kPathLine = new THREE.Line(pathGeo, pathMat);
    kPathLine.renderOrder = 19;

    // Trajectory Tube-like Bead Dots (start / mid / end markers along ROM arc!)
    const beadGeo = new THREE.SphereGeometry(0.014, 8, 8);
    const beadMat = mkGlowMat(0x7dd3fc, 0.85);
    const kBeads = [];
    for (let i = 0; i < 9; i++) {
      const b = new THREE.Mesh(beadGeo, beadMat);
      b.renderOrder = 19;
      grp.add(b);
      kBeads.push(b);
    }

    // Live 3D Motion Direction Arrow (Shaft + Cone pointing along live movement tangent!)
    const arrMat = mkGlowMat(0x10b981, 0.96);
    const kArrowGrp = new THREE.Group();
    const kArrShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.13, 8), arrMat);
    kArrShaft.position.y = 0.065;
    const kArrCone = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.072, 12), arrMat);
    kArrCone.position.y = 0.155;
    kArrShaft.renderOrder = 22; kArrCone.renderOrder = 22;
    kArrowGrp.add(kArrShaft, kArrCone);

    grp.add(kJoint1, kJoint2, kLock1, kLock2, kAxis, kSpinGrp, kPathLine, kArrowGrp);
    return { grp, kJoint1, kJoint2, kLock1, kLock2, kAxis, kSpinGrp, kPathLine, kBeads, kArrowGrp, arrMat, pathMat };
  },

  updateKinematics(kinSpec, p) {
    if (!this.kin) return;
    const K = this.kin;
    const show = !!this.showKinematics && !!kinSpec;
    K.grp.visible = show;

    // Update HUD kinematic tag even if user hides 3D arrows
    const kinEl = document.getElementById("bio3dKin");
    if (kinEl) {
      if (kinSpec && (kinSpec.joint || kinSpec.jointEn)) {
        const jTxt = isEn() ? (kinSpec.jointEn || kinSpec.joint) : kinSpec.joint;
        const aTxt = kinSpec.anchor ? (isEn() ? (kinSpec.anchorEn || kinSpec.anchor) : kinSpec.anchor) : "";
        kinEl.innerHTML = `<span style="color:#38bdf8;">🎯 ${jTxt}</span>` + (aTxt ? ` <span style="color:#34d399;">· 🔒 ${aTxt}</span>` : "");
        kinEl.style.display = "block";
      } else {
        kinEl.style.display = "none";
      }
    }
    if (!show) return;

    const pulse = 1.0 + Math.sin(p * Math.PI * 6) * 0.16;
    const camPos = this.camera ? this.camera.position : this.v3(0, 1.5, 3);

    // 1. Primary Moving Joint Halos (always face camera for crystal-clear visibility!)
    const mjs = kinSpec.moveJoints || [];
    [K.kJoint1, K.kJoint2].forEach((mesh, idx) => {
      if (mjs[idx]) {
        mesh.visible = true;
        mesh.position.copy(mjs[idx]);
        mesh.scale.setScalar(pulse);
        mesh.lookAt(camPos);
      } else {
        mesh.visible = false;
      }
    });

    // 2. Fixed Anchor Lock Rings (Emerald)
    const ljs = kinSpec.lockJoints || [];
    [K.kLock1, K.kLock2].forEach((mesh, idx) => {
      if (ljs[idx]) {
        mesh.visible = true;
        mesh.position.copy(ljs[idx]);
        mesh.lookAt(camPos);
      } else {
        mesh.visible = false;
      }
    });

    // 3. Golden Rotation Axis Rod (+ optional Axial Spin Ring wrapping around axis!)
    if (kinSpec.axis && kinSpec.axis.length === 2) {
      const a0 = kinSpec.axis[0], a1 = kinSpec.axis[1];
      const axDir = a1.clone().sub(a0);
      if (axDir.lengthSq() > 1e-5) {
        axDir.normalize();
        const extA = a0.clone().addScaledVector(axDir, -0.14);
        const extB = a1.clone().addScaledVector(axDir, 0.14);
        K.kAxis.visible = true;
        this.placeLimb(K.kAxis, extA, extB, 1.0);
        if (kinSpec.axialSpin) {
          K.kSpinGrp.visible = true;
          const mid = a0.clone().lerp(a1, 0.52);
          K.kSpinGrp.position.copy(mid);
          const qAxis = new THREE.Quaternion().setFromUnitVectors(this.v3(0, 0, 1), axDir);
          K.kSpinGrp.quaternion.copy(qAxis);
          K.kSpinGrp.rotateZ(p * Math.PI * 2 * (kinSpec.spinSign || 1));
        } else {
          K.kSpinGrp.visible = false;
        }
      } else {
        K.kAxis.visible = false; K.kSpinGrp.visible = false;
      }
    } else {
      K.kAxis.visible = false; K.kSpinGrp.visible = false;
    }

    // 4. Full-ROM 3D Trajectory Arc + Dotted Beads
    const pts = kinSpec.arcPts || [];
    if (pts.length >= 2) {
      K.kPathLine.visible = true;
      const attr = K.kPathLine.geometry.attributes.position;
      const n = Math.min(25, pts.length);
      for (let i = 0; i < 25; i++) {
        const pt = pts[Math.min(n - 1, Math.round((i / 24) * (n - 1)))];
        attr.setXYZ(i, pt.x, pt.y, pt.z);
      }
      attr.needsUpdate = true;
      K.kPathLine.geometry.setDrawRange(0, 25);
      K.pathMat.color.set(kinSpec.pathColor || "#38bdf8");
      K.kBeads.forEach((b, i) => {
        const pt = pts[Math.min(n - 1, Math.round((i / (K.kBeads.length - 1)) * (n - 1)))];
        b.visible = true;
        b.position.copy(pt);
      });
    } else {
      K.kPathLine.visible = false;
      K.kBeads.forEach(b => { b.visible = false; });
    }

    // 5. Live 3D Directional Movement Arrow at Moving Endpoint
    if (kinSpec.arrowPos && kinSpec.arrowDir && kinSpec.arrowDir.lengthSq() > 1e-5) {
      K.kArrowGrp.visible = true;
      K.kArrowGrp.position.copy(kinSpec.arrowPos);
      const u = kinSpec.arrowDir.clone().normalize();
      K.kArrowGrp.quaternion.setFromUnitVectors(this.v3(0, 1, 0), u);
      K.arrMat.color.set(kinSpec.arrowColor || "#10b981");
    } else {
      K.kArrowGrp.visible = false;
    }
  },

  // ---------- Pose Evaluator: Returns Exact 3D Skeleton + Configures Props ----------
  applyPose(p) {
    const { rig, style, incline, prim = [], sec = [], tendon = [] } = this.spec;
    const M = this.mannequin;
    const P = this.props;
    this.hideAllProps();

    // Default Standing Athlete Reference (meters, Y up, +Z forward, +X left)
    let pelvis = this.v3(0, 0.94, 0);
    let chest = this.v3(0, 1.42, 0);
    let torsoFwd = this.v3(0, 0, 1);
    let headTilt = 0;
    let footL = this.v3(0.15, 0.035, 0.02);
    let footR = this.v3(-0.15, 0.035, 0.02);
    let kneePoleL = this.v3(0.25, 0.1, 1);
    let kneePoleR = this.v3(-0.25, 0.1, 1);
    let handL = this.v3(0.28, 0.96, 0.06);
    let handR = this.v3(-0.28, 0.96, 0.06);
    let elbPoleL = this.v3(0.4, -0.1, -1);
    let elbPoleR = this.v3(-0.4, -0.1, -1);
    let stage = "ACTIVE", stageCol = "#10b981", metric = "", pulseAmt = 0.5;
    let camTargetY = 0.95;
    let elbLOverride = null, elbROverride = null, kneeLOverride = null, kneeROverride = null;
    let kinSpec = null;
    let focusCam = null;

    const L_THIGH = 0.44, L_SHIN = 0.43, L_UARM = 0.30, L_FARM = 0.28;

    if (rig === "squat") {
      const w = this.tempoWave(p, 0.46, 0.56, 0.86); const d = w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.35 + d * 0.65;
      if (style === "hack") {
        // 45° Hack Squat Machine: angled backrest sled behind athlete, feet forward!
        const slide = d * 0.40;
        P.bench.visible = true; P.bench.position.set(0, 0.22 - slide * 0.65, -0.26 - slide * 0.45);
        P.bench.userData.backPivot.rotation.x = 0.92;
        footL.set(0.16, 0.05, 0.30); footR.set(-0.16, 0.05, 0.30);
        pelvis.set(0, 0.84 - slide * 0.65, -0.02 - slide * 0.45);
        chest.set(0, pelvis.y + 0.41, pelvis.z - 0.25);
        torsoFwd.set(0, 0.52, 0.85).normalize();
        handL.set(0.24, chest.y + 0.06, chest.z + 0.12); handR.set(-0.24, chest.y + 0.06, chest.z + 0.12);
        elbPoleL.set(0.4, -0.3, 0.8); elbPoleR.set(-0.4, -0.3, 0.8);
        stage = d > 0.7 ? "HACK SLED 45° 靠背滑轨深蹲" : w.stage;
        metric = "下背贴紧靠垫 · 全幅度屈膝";
      } else {
        footL.set(0.19, 0.035, 0.04); footR.set(-0.19, 0.035, 0.04);
        const lean = (style === "front" || style === "goblet" || style === "zercher") ? this.lerp(0.05, 0.24, d) : this.lerp(0.06, 0.54, d);
        pelvis.set(0, this.lerp(0.92, 0.48, d), this.lerp(0, style === "front" || style === "goblet" ? -0.18 : -0.28, d));
        chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
        if (style === "goblet") {
          handL.set(0.08, chest.y - 0.08, chest.z + 0.24); handR.set(-0.08, chest.y - 0.08, chest.z + 0.24);
          P.dbL.visible = true; P.dbL.position.set(0, chest.y - 0.08, chest.z + 0.24); P.dbL.rotation.set(0, 0, Math.PI / 2);
        } else {
          const barY = style === "front" ? chest.y + 0.02 : (style === "zercher" ? chest.y - 0.16 : chest.y + 0.05);
          const barZ = style === "front" ? chest.z + 0.13 : (style === "zercher" ? chest.z + 0.22 : chest.z - 0.06);
          handL.set(style === "front" || style === "zercher" ? 0.22 : 0.38, barY, barZ);
          handR.set(style === "front" || style === "zercher" ? -0.22 : -0.38, barY, barZ);
          if (style === "front") { elbPoleL.set(0.1, 0.2, 1); elbPoleR.set(-0.1, 0.2, 1); }
          P.barbell.visible = true; P.barbell.position.set(0, barY, barZ); P.barbell.rotation.set(0, 0, 0);
        }
        metric = `深度: ${Math.round(d * 100)}%`;
      }
    } else if (rig === "leg_press") {
      const w = this.tempoWave(p, 0.48, 0.58, 0.88); const d = w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + d * 0.7; camTargetY = 0.72;
      P.bench.visible = true; P.bench.position.set(0, -0.06, -0.18); P.bench.userData.backPivot.rotation.x = 0.72;
      pelvis.set(0, 0.44, 0.04);
      chest.set(0, 0.44 + Math.sin(0.72) * 0.48, 0.04 - Math.cos(0.72) * 0.48);
      torsoFwd.set(0, Math.cos(0.72), Math.sin(0.72)).normalize();
      const fY = this.lerp(0.98, 0.68, d), fZ = this.lerp(0.64, 0.32, d);
      footL.set(0.18, fY, fZ); footR.set(-0.18, fY, fZ);
      kneePoleL.set(0.18, 0.6, 0.8); kneePoleR.set(-0.18, 0.6, 0.8);
      handL.set(0.26, 0.46, 0.06); handR.set(-0.26, 0.46, 0.06);
      P.barbell.visible = true; P.barbell.position.set(0, fY + 0.06, fZ + 0.14); P.barbell.rotation.set(0, 0, 0);
      metric = "零脊柱轴向压迫 · 不锁膝";
    } else if (rig === "deadlift") {
      let pull;
      if (p < 0.14) { pull = 0; stage = "PRE-TENSION 预紧"; stageCol = "#f59e0b"; }
      else if (p < 0.46) { pull = this.smooth((p - 0.14) / 0.32); stage = "CONCENTRIC 爆发拉起"; stageCol = "#10b981"; }
      else if (p < 0.62) { pull = 1; stage = "LOCKOUT 顶峰夹臀"; stageCol = "#38bdf8"; }
      else { pull = 1 - this.smooth((p - 0.62) / 0.38); stage = "LOWER 控速下放"; stageCol = "#94a3b8"; }
      pulseAmt = 0.3 + pull * 0.7;
      const sx = style === "sumo" ? 0.34 : 0.16;
      footL.set(sx, 0.035, 0.02); footR.set(-sx, 0.035, 0.02);
      const lean = this.lerp(style === "sumo" ? 0.96 : 1.22, 0.04, pull);
      pelvis.set(0, this.lerp(style === "sumo" ? 0.48 : 0.62, 0.90, pull), this.lerp(style === "sumo" ? -0.22 : -0.30, -0.02, pull));
      chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
      const barY = this.lerp(0.24, 0.86, pull), barZ = 0.16;
      handL.set(style === "sumo" ? 0.18 : 0.28, barY, barZ); handR.set(style === "sumo" ? -0.18 : -0.28, barY, barZ);
      P.barbell.visible = true; P.barbell.position.set(0, barY, barZ); P.barbell.rotation.set(0, 0, 0);
      metric = "🔒 助力带保护指屈肌";
    } else if (rig === "rdl") {
      const w = this.tempoWave(p, 0.50, 0.60, 0.88); const d = w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.25 + d * 0.75;
      footL.set(0.14, 0.035, 0.06);
      footR.set(-0.14, 0.035, style === "bstance" ? -0.22 : 0.06);
      const lean = this.lerp(0.06, 1.22, d);
      pelvis.set(0, this.lerp(0.94, 0.82, d), this.lerp(0, -0.28, d));
      chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
      const hY = chest.y - 0.54, hZ = chest.z - 0.02;
      handL.set(0.24, hY, hZ); handR.set(-0.24, hY, hZ);
      if (style === "bstance") {
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, 0, 0);
        P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, 0, 0);
      } else {
        P.barbell.visible = true; P.barbell.position.set(0, hY, hZ); P.barbell.rotation.set(0, 0, 0);
      }
      metric = `髋铰链: ${Math.round(lean * 57.3)}°`;
    } else if (rig === "hip_thrust") {
      const w = this.tempoWave(p, 0.34, 0.56, 0.88); const up = 1 - w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.25 + up * 0.75; camTargetY = 0.6;
      P.bench.visible = true; P.bench.position.set(0, 0, -0.62); P.bench.userData.backPivot.rotation.x = 0;
      const hAng = this.lerp(0.64, 0.04, up);
      chest.set(0, 0.54, -0.22);
      pelvis.set(0, chest.y - Math.sin(hAng) * 0.48, chest.z + Math.cos(hAng) * 0.48);
      torsoFwd.set(0, Math.cos(hAng), Math.sin(hAng)).normalize();
      footL.set(0.18, 0.035, 0.64); footR.set(-0.18, 0.035, 0.64);
      kneePoleL.set(0.1, 1, 0.2); kneePoleR.set(-0.1, 1, 0.2);
      handL.set(0.28, pelvis.y + 0.08, pelvis.z); handR.set(-0.28, pelvis.y + 0.08, pelvis.z);
      P.barbell.visible = true; P.barbell.position.set(0, pelvis.y + 0.10, pelvis.z); P.barbell.rotation.set(0, 0, 0);
      metric = up > 0.8 ? "顶峰夹臀停顿 2s" : "髋部垂直驱动";
    } else if (rig === "seated_gm") {
      const w = this.tempoWave(p, 0.48, 0.60, 0.90); const d = w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + d * 0.7; camTargetY = 0.78;
      P.bench.visible = true; P.bench.position.set(0, 0, -0.15); P.bench.userData.backPivot.rotation.x = 0;
      pelvis.set(0, 0.54, 0.05);
      const lean = this.lerp(0.05, 1.05, d);
      chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
      footL.set(0.32, 0.035, 0.44); footR.set(-0.32, 0.035, 0.44);
      kneePoleL.set(0.30, 0.90, 0.50); kneePoleR.set(-0.30, 0.90, 0.50);
      handL.set(0.34, chest.y + 0.04, chest.z - 0.05); handR.set(-0.34, chest.y + 0.04, chest.z - 0.05);
      P.barbell.visible = true; P.barbell.position.set(0, chest.y + 0.04, chest.z - 0.05); P.barbell.rotation.set(0, 0, 0);
      metric = `前倾: ${Math.round(lean * 57.3)}°`;
    } else if (rig === "kb_swing") {
      const sw = (Math.sin(p * Math.PI * 2 - Math.PI * 0.5) + 1) * 0.5;
      stage = sw > 0.5 ? "EXPLOSIVE HIP SNAP" : "HINGE LOAD"; stageCol = "#f59e0b"; pulseAmt = sw;
      const lean = this.lerp(0.88, -0.02, sw);
      pelvis.set(0, this.lerp(0.82, 0.94, sw), this.lerp(-0.24, 0.04, sw));
      chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
      footL.set(0.22, 0.035, 0.04); footR.set(-0.22, 0.035, 0.04);
      const aAng = this.lerp(-1.9, -0.1, sw);
      const hY = chest.y + Math.sin(aAng) * 0.52, hZ = chest.z + Math.cos(aAng) * 0.52;
      handL.set(0.07, hY, hZ); handR.set(-0.07, hY, hZ);
      elbPoleL.set(0.5, -0.8, -0.3); elbPoleR.set(-0.5, -0.8, -0.3);
      P.dbL.visible = true; P.dbL.position.set(0, hY, hZ + 0.05); P.dbL.rotation.set(0, 0, 0);
      metric = "爆发伸髋 RFD";
    } else if (rig === "nordic") {
      const isGhr = style === "ghr";
      const w = this.tempoWave(p, isGhr ? 0.46 : 0.65, isGhr ? 0.56 : 0.72, 0.94); const d = w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.35 + d * 0.65; camTargetY = isGhr ? 0.76 : 0.58;
      const baseY = isGhr ? 0.44 : 0.09;
      if (isGhr) { P.plyoBox.visible = true; P.plyoBox.position.set(0, 0.08, -0.02); }
      footL.set(0.14, baseY - 0.01, -0.42); footR.set(-0.14, baseY - 0.01, -0.42);
      const ang = this.lerp(0.10, isGhr ? 1.48 : 1.15, d);
      pelvis.set(0, baseY + Math.cos(ang) * 0.44, Math.sin(ang) * 0.44);
      chest.set(0, pelvis.y + Math.cos(ang) * 0.48, pelvis.z + Math.sin(ang) * 0.48);
      kneePoleL.set(0, -1, 1); kneePoleR.set(0, -1, 1);
      handL.set(0.16, chest.y - 0.14, chest.z + 0.20); handR.set(-0.16, chest.y - 0.14, chest.z + 0.20);
      metric = isGhr ? "GHR 伸髋+屈膝双重装甲" : "极慢离心 4–5s";
    } else if (rig === "bench") {
      const isPause = style === "bar" || style === "floor";
      const w = this.tempoWave(p, 0.42, isPause ? 0.62 : 0.50, 0.84); const d = w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + d * 0.7; camTargetY = 0.72;
      const incRad = (incline || 0) * Math.PI / 180;
      const by = style === "floor" ? 0.14 : 0.54;
      if (style !== "floor") {
        P.bench.visible = true; P.bench.position.set(0, 0, 0); P.bench.userData.backPivot.rotation.x = incRad;
      }
      pelvis.set(0, by, 0.16);
      chest.set(0, by + Math.sin(incRad) * 0.48, 0.16 - Math.cos(incRad) * 0.48);
      torsoFwd.set(0, Math.cos(incRad), Math.sin(incRad)).normalize();
      footL.set(0.24, 0.035, 0.58); footR.set(-0.24, 0.035, 0.58);
      kneePoleL.set(0.2, 1, 0.2); kneePoleR.set(-0.2, 1, 0.2);
      const hY = chest.y + this.lerp(0.56, 0.16, d);
      const hZ = chest.z + this.lerp(0.02, 0.09, d);
      const sx = style === "db" ? this.lerp(0.22, 0.34, d) : 0.36;
      handL.set(sx, hY, hZ); handR.set(-sx, hY, hZ);
      elbPoleL.set(0.7, -0.4, 0.5); elbPoleR.set(-0.7, -0.4, 0.5);
      if (style === "db") {
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, 0, 0);
        P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, 0, 0);
      } else {
        P.barbell.visible = true; P.barbell.position.set(0, hY, hZ); P.barbell.rotation.set(0, 0, 0);
      }
      metric = incline ? `上斜 ${incline}°` : (isPause ? "底端停顿 1.0s" : "平板推胸");
    } else if (rig === "cable_fly") {
      const w = this.tempoWave(p, 0.40, 0.58, 0.90); const sq = 1 - w.val;
      pulseAmt = 0.25 + sq * 0.75;
      if (style === "pec_deck") {
        // Seated Pec Deck Machine
        stage = sq > 0.85 ? "PEC DECK 坐姿蝴蝶机夹胸" : w.stage; stageCol = w.color; camTargetY = 0.92;
        P.legMachine.visible = true; P.legMachine.userData.lmRoller.visible = false;
        pelvis.set(0, 0.78, -0.02); chest.set(0, 1.24, -0.06);
        footL.set(0.16, 0.035, 0.36); footR.set(-0.16, 0.035, 0.36);
        kneePoleL.set(0.15, 0.95, 0.50); kneePoleR.set(-0.15, 0.95, 0.50);
        const ang = this.lerp(0.08, 1.40, sq);
        handL.set(0.20 + Math.cos(ang) * 0.48, 1.26, -0.02 + Math.sin(ang) * 0.48);
        handR.set(-handL.x, 1.26, handL.z);
        elbPoleL.set(1.0, 0.0, -0.25); elbPoleR.set(-1.0, 0.0, -0.25);
        metric = "坐姿孤立 · 顶峰挤压1s";
      } else {
        stage = sq > 0.85 ? "PEAK SQUEEZE 顶峰挤压" : w.stage; stageCol = w.color;
        footL.set(0.16, 0.035, 0.18); footR.set(-0.16, 0.035, -0.14);
        pelvis.set(0, 0.92, 0); chest.set(0, 1.39, 0.08);
        const sx = this.lerp(0.66, 0.08, sq);
        const hy = style === "low_high" ? this.lerp(0.92, 1.48, sq) : this.lerp(1.58, 1.04, sq);
        const hz = this.lerp(0.18, 0.58, sq);
        handL.set(sx, hy, hz); handR.set(-sx, hy, hz);
        elbPoleL.set(0.9, -0.1, -0.3); elbPoleR.set(-0.9, -0.1, -0.3);
        P.cableGrp.visible = true;
        const py = style === "low_high" ? 0.28 : 2.02;
        P.cableGrp.userData.cPostL.position.set(1.15, 1.1, -0.1); P.cableGrp.userData.cPostR.position.set(-1.15, 1.1, -0.1);
        this.placeLimb(P.cableGrp.userData.cLineL, this.v3(1.15, py, -0.1), handL, 1);
        this.placeLimb(P.cableGrp.userData.cLineR, this.v3(-1.15, py, -0.1), handR, 1);
        P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: this.v3(1.15, py, -0.1), to: "palmL", sc: 1 }, { line: "cLineR", from: this.v3(-1.15, py, -0.1), to: "palmR", sc: 1 }];
        metric = "全程恒定张力";
      }
    } else if (rig === "dips") {
      const w = this.tempoWave(p, 0.46, 0.56, 0.86); const d = w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + d * 0.7; camTargetY = 1.15;
      P.dipBars.visible = true;
      handL.set(0.31, 1.18, 0.04); handR.set(-0.31, 1.18, 0.04);
      chest.set(0, this.lerp(1.58, 1.24, d), 0.10);
      pelvis.set(0, chest.y - 0.46, chest.z - 0.14);
      footL.set(0.12, pelvis.y - 0.58, pelvis.z - 0.28); footR.set(-0.12, pelvis.y - 0.58, pelvis.z - 0.28);
      elbPoleL.set(0.3, 0.2, -1); elbPoleR.set(-0.3, 0.2, -1);
      metric = "前倾 15° 偏重下胸";
    } else if (rig === "pushup") {
      if (style === "incline_plyo") {
        // 50cm Box Incline Plyometric Push-Up (hands lift 10cm clear off box!)
        P.plyoBox.visible = true; P.plyoBox.position.set(0, 0.14, 0.56); P.plyoBox.scale.set(1.0, 1.45, 0.95);
        camTargetY = 0.62;
        let dip = 0, air = 0;
        if (p < 0.28) { dip = this.smooth(p / 0.28); stage = "ECCENTRIC 离心控制"; stageCol = "#38bdf8"; }
        else if (p < 0.58) { const tt = (p - 0.28) / 0.30; air = Math.sin(tt * Math.PI); dip = (1 - tt) * 0.4; stage = "EXPLOSIVE LIFT-OFF 离箱 10cm!"; stageCol = "#f59e0b"; }
        else { const tt = (p - 0.58) / 0.42; dip = Math.sin(tt * Math.PI) * 0.35; stage = "SOFT CATCH 弹性缓冲着陆"; stageCol = "#10b981"; }
        pulseAmt = 0.35 + air * 0.65;
        footL.set(0.14, 0.04, -0.76); footR.set(-0.14, 0.04, -0.76);
        kneePoleL.set(0.10, -0.90, 0.40); kneePoleR.set(-0.10, -0.90, 0.40);
        const ang = 0.62 - dip * 0.24 + air * 0.14;
        pelvis.set(0, 0.06 + Math.sin(ang) * 0.80, -0.76 + Math.cos(ang) * 0.80);
        chest.set(0, pelvis.y + Math.sin(ang) * 0.48, pelvis.z + Math.cos(ang) * 0.48);
        torsoFwd.set(0, -Math.cos(ang), Math.sin(ang)).normalize();
        const boxTopY = 0.48;
        handL.set(0.28, boxTopY + air * 0.12, 0.52 - air * 0.05);
        handR.set(-0.28, boxTopY + air * 0.12, 0.52 - air * 0.05);
        elbPoleL.set(0.7, 0.2, -0.7); elbPoleR.set(-0.7, 0.2, -0.7);
        metric = "50cm高箱 · 护腕TFCC成骨";
      } else {
        const w = this.tempoWave(p, 0.44, 0.54, 0.86); const d = w.val;
        stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + d * 0.7; camTargetY = 0.42;
        footL.set(0.14, 0.05, -0.78); footR.set(-0.14, 0.05, -0.78);
        kneePoleL.set(0.10, -0.90, 0.40); kneePoleR.set(-0.10, -0.90, 0.40);
        handL.set(0.32, 0.04, 0.56); handR.set(-0.32, 0.04, 0.56);
        const ang = this.lerp(0.38, 0.12, d);
        pelvis.set(0, 0.08 + Math.sin(ang) * 0.82, -0.78 + Math.cos(ang) * 0.82);
        chest.set(0, pelvis.y + Math.sin(ang) * 0.48, pelvis.z + Math.cos(ang) * 0.48);
        torsoFwd.set(0, -1, 0.2).normalize();
        elbPoleL.set(0.7, 0.4, -0.7); elbPoleR.set(-0.7, 0.4, -0.7);
        metric = d < 0.1 ? "顶峰前锯肌推远" : "核心刚性绷直";
      }
    } else if (rig === "medball") {
      P.medball.visible = true;
      if (style === "slam") {
        // Overhead Medicine Ball Slam (Pure concentric high strain-rate!)
        camTargetY = 1.05;
        footL.set(0.20, 0.035, 0.04); footR.set(-0.20, 0.035, 0.04);
        let lean = 0, hipY = 0.94, hY = 1.35, hZ = 0.30, bY = 1.35, bZ = 0.34, imp = 0;
        if (p < 0.32) {
          const tt = this.smooth(p / 0.32);
          stage = "OVERHEAD EXTEND 过头完全伸展"; stageCol = "#38bdf8";
          lean = this.lerp(0.08, -0.10, tt); hipY = this.lerp(0.92, 0.97, tt);
          hY = this.lerp(1.30, 1.96, tt); hZ = this.lerp(0.26, 0.08, tt);
          bY = hY + 0.06; bZ = hZ + 0.02;
        } else if (p < 0.56) {
          const tt = this.smooth((p - 0.32) / 0.24);
          stage = "EXPLOSIVE SLAM 爆发下砸!"; stageCol = "#f59e0b";
          lean = this.lerp(-0.10, 0.72, tt); hipY = this.lerp(0.97, 0.74, tt);
          hY = this.lerp(1.96, 0.72, tt); hZ = this.lerp(0.08, 0.44, tt);
          bY = this.lerp(2.02, 0.14, tt * tt); bZ = this.lerp(0.10, 0.46, tt);
          if (tt > 0.8) imp = (tt - 0.8) / 0.2;
        } else if (p < 0.74) {
          const tt = (p - 0.56) / 0.18;
          stage = "FLOOR IMPACT 零腕冲击成骨"; stageCol = "#10b981";
          lean = 0.88; hipY = 0.58; hY = 0.52; hZ = 0.42; bY = 0.14; bZ = 0.46; imp = 1 - tt;
        } else {
          const tt = this.smooth((p - 0.74) / 0.26);
          stage = "RESET 屈髋拾球"; stageCol = "#94a3b8";
          lean = this.lerp(0.95, 0.08, tt); hipY = this.lerp(0.54, 0.92, tt);
          hY = this.lerp(0.32, 1.30, tt); hZ = this.lerp(0.44, 0.26, tt);
          bY = hY; bZ = hZ + 0.04;
        }
        pulseAmt = 0.35 + imp * 0.65;
        pelvis.set(0, hipY, -lean * 0.24);
        chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
        handL.set(0.155, hY, hZ); handR.set(-0.155, hY, hZ);
        elbPoleL.set(0.5, 0.1, 0.5); elbPoleR.set(-0.5, 0.1, 0.5);
        P.medball.position.set(0, bY, bZ);
        P.medball.userData.heldPhase = (p < 0.34 || p >= 0.78);
        P.medball.userData.slamMode = true;
        if (imp > 0.05) {
          P.plyoBox.visible = true; P.plyoBox.position.set(0, -10, 0); // keep box hidden, show ring? Instead use recoveryAura pulse on floor!
          P.plyoBox.visible = false;
          P.recoveryAura.visible = true;
          P.recoveryAura.position.set(0, 0.01, 0.46);
          P.recoveryAura.children.forEach(r => { r.scale.setScalar(0.35 + (1 - imp) * 0.55); r.material.color.set("#f59e0b"); });
        } else { P.recoveryAura.position.set(0, 0, 0); }
        metric = "4–8kg 砸球 · 零手腕冲击";
      } else {
        // Medicine Ball Chest Pass / Wall Rebound!
        P.reboundWall.visible = true; camTargetY = 1.08;
        footL.set(0.16, 0.035, 0.16); footR.set(-0.16, 0.035, -0.18);
        let push = 0, bZ = 0.32, wallHit = 0;
        if (p < 0.22) {
          const tt = this.smooth(p / 0.22);
          stage = "LOAD 胸前蓄力"; stageCol = "#38bdf8";
          push = 0.08 * (1 - tt); bZ = 0.26 + push * 0.34;
        } else if (p < 0.48) {
          const tt = this.smooth((p - 0.22) / 0.26);
          stage = "EXPLOSIVE PASS 爆发撞墙推射!"; stageCol = "#f59e0b";
          push = Math.min(1, tt * 1.35);
          bZ = this.lerp(0.30, 1.11, tt);
          if (tt > 0.82) wallHit = (tt - 0.82) / 0.18;
        } else if (p < 0.72) {
          const tt = this.smooth((p - 0.48) / 0.24);
          stage = tt < 0.35 ? "WALL IMPACT 桡骨高应变率!" : "ELASTIC CATCH 软肘弹性缓冲"; stageCol = "#10b981";
          push = this.lerp(1.0, 0.65, tt);
          bZ = this.lerp(1.11, 0.54, tt);
          wallHit = Math.max(0, 1 - tt * 3);
        } else {
          const tt = this.smooth((p - 0.72) / 0.28);
          stage = "ELASTIC CATCH 软肘弹性缓冲"; stageCol = "#38bdf8";
          push = this.lerp(0.65, 0.08, tt); bZ = 0.26 + push * 0.38;
        }
        pulseAmt = 0.35 + Math.max(push * 0.45, wallHit * 0.65);
        pelvis.set(0, 0.90, push * 0.06);
        chest.set(0, 1.36, 0.06 + push * 0.10);
        const hz = chest.z + this.lerp(0.24, 0.52, push);
        handL.set(0.162, 1.32, hz); handR.set(-0.162, 1.32, hz);
        elbPoleL.set(0.8, -0.35, -0.4); elbPoleR.set(-0.8, -0.35, -0.4);
        P.medball.position.set(0, 1.32, Math.max(hz + 0.09, bZ));
        P.medball.userData.heldPhase = (p < 0.23 || p >= 0.73);
        P.medball.userData.slamMode = false;
        P.medball.userData.flightZ = bZ;
        P.reboundWall.userData.rwRing.visible = wallHit > 0.05;
        P.reboundWall.userData.rwRing.scale.setScalar(0.7 + (1 - wallHit) * 1.4);
        P.reboundWall.userData.rwRing.material.opacity = wallHit * 0.9;
        metric = "3–5kg 药球 · 护腕中立位";
      }
    } else if (rig === "ohp") {
      let lift = 0, dip = 0;
      if (style === "push" && p < 0.16) { dip = Math.sin((p / 0.16) * Math.PI); stage = "SHALLOW DIP 浅蹲驱动"; stageCol = "#f59e0b"; }
      else if (p < 0.48) { const st = style === "push" ? 0.16 : 0.08; lift = this.smooth((p - st) / (0.48 - st)); stage = "CONCENTRIC 垂直过头推"; stageCol = "#10b981"; }
      else if (p < 0.62) { lift = 1; stage = "WINDOW LOCKOUT 穿窗锁定"; stageCol = "#38bdf8"; }
      else { lift = 1 - this.smooth((p - 0.62) / 0.38); stage = "ECCENTRIC 控速回落"; stageCol = "#94a3b8"; }
      pulseAmt = 0.3 + lift * 0.7; camTargetY = 1.25;
      pelvis.set(0, 0.94 - dip * 0.14, -dip * 0.06);
      chest.set(0, pelvis.y + 0.48, pelvis.z + lift * 0.03);
      const hY = chest.y + this.lerp(0.05, 0.56, lift);
      const hZ = chest.z + this.lerp(0.14, 0.02, lift);
      if (style === "single_db") {
        handL.set(0.26, hY, hZ); handR.set(-0.34, 1.05, 0.05);
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, 0, 0);
      } else if (style === "arnold") {
        handL.set(this.lerp(0.18, 0.28, lift), hY, hZ); handR.set(-this.lerp(0.18, 0.28, lift), hY, hZ);
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, lift * 1.4, 0);
        P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, -lift * 1.4, 0);
      } else {
        handL.set(0.32, hY, hZ); handR.set(-0.32, hY, hZ);
        P.barbell.visible = true; P.barbell.position.set(0, hY, hZ); P.barbell.rotation.set(0, 0, 0);
      }
      elbPoleL.set(0.3, -0.3, 1); elbPoleR.set(-0.3, -0.3, 1);
      metric = lift > 0.85 ? "过头穿窗锁死" : "垂直杠铃轨迹";
    } else if (rig === "lateral_raise") {
      const w = this.tempoWave(p, 0.36, 0.54, 0.90); const lift = 1 - w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.25 + lift * 0.75; camTargetY = 1.15;
      const maxAng = style === "lu" ? Math.PI * 0.94 : Math.PI * 0.48;
      const ang = this.lerp(0.12, maxAng, lift);
      if (style === "front") {
        const fAng = this.lerp(-1.42, 0.08, lift);
        handL.set(0.21, 1.44 + Math.sin(fAng) * 0.54, Math.cos(fAng) * 0.54);
        handR.set(-0.21, handL.y, handL.z);
        elbPoleL.set(0.5, -0.8, -0.3); elbPoleR.set(-0.5, -0.8, -0.3);
      } else {
        handL.set(0.20 + Math.sin(ang) * 0.54, 1.44 - Math.cos(ang) * 0.54, 0.14 * Math.sin(ang));
        handR.set(style === "cable" ? -0.26 : -(0.20 + Math.sin(ang) * 0.54), style === "cable" ? 0.96 : (1.44 - Math.cos(ang) * 0.54), style === "cable" ? 0.04 : 0.14 * Math.sin(ang));
        elbPoleL.set(0.5, 0.1, -0.5); elbPoleR.set(-0.5, 0.1, -0.5);
      }
      if (style === "cable") {
        P.cableGrp.visible = true; P.cableGrp.userData.cPostR.position.set(-0.95, 1.1, 0);
        P.cableGrp.userData.cPostL.visible = false; P.cableGrp.userData.cLineR.visible = false;
        this.placeLimb(P.cableGrp.userData.cLineL, this.v3(-0.95, 0.85, 0), handL, 1);
        P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: this.v3(-0.95, 0.85, 0), to: "palmL", sc: 1 }];
      } else {
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, Math.PI / 2, 0);
        P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, Math.PI / 2, 0);
      }
      metric = `外展角: ${Math.round(ang * 57.3)}°`;
    } else if (rig === "pullup") {
      P.pullupRig.visible = true; camTargetY = 1.48;
      let pull;
      if (style === "lockoff") { pull = 0.78; stage = "ISOMETRIC 90° LOCK-OFF"; stageCol = "#f59e0b"; }
      else if (style === "scapular") { pull = ((Math.sin(p * Math.PI * 2 - Math.PI / 2) + 1) * 0.5) * 0.22; stage = "SCAPULAR DEPRESSION"; stageCol = "#10b981"; }
      else if (style === "explosive") {
        pull = p < 0.26 ? this.smooth(p / 0.26) * 1.12 : (p < 0.40 ? 1.12 : 1.12 * (1 - this.smooth((p - 0.40) / 0.60)));
        stage = p < 0.38 ? "EXPLOSIVE PV > 1.0 m/s" : "CONTROLLED DESCENT"; stageCol = "#10b981";
      } else { const w = this.tempoWave(p, 0.36, 0.50, 0.90); pull = 1 - w.val; stage = w.stage; stageCol = w.color; }
      pulseAmt = 0.3 + Math.min(1, pull) * 0.7;
      const sx = style === "archer" ? 0.52 : 0.32;
      handL.set(sx, 2.26, 0); handR.set(-sx, 2.26, 0);
      const shiftX = style === "archer" ? pull * 0.22 : 0;
      chest.set(shiftX, this.lerp(1.68, 2.12, pull), -0.06);
      pelvis.set(shiftX, chest.y - 0.48, -0.06);
      footL.set(shiftX + 0.10, pelvis.y - 0.78, -0.14); footR.set(shiftX - 0.10, pelvis.y - 0.78, -0.14);
      elbPoleL.set(0.6, -0.3, 0.5); elbPoleR.set(-0.6, -0.3, 0.5);
      if (style === "weighted") {
        P.pullupRig.userData.beltPlate.visible = true;
        P.pullupRig.userData.beltPlate.position.set(shiftX, pelvis.y - 0.24, 0.04);
      }
      metric = style === "lockoff" ? "90° 锁臂停顿" : "胸口主动找杠";
    } else if (rig === "pulldown") {
      const w = this.tempoWave(p, 0.38, 0.56, 0.90); const pull = 1 - w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.25 + pull * 0.75; camTargetY = 1.1;
      if (style !== "half_kneel") {
        P.bench.visible = true; P.bench.position.set(0, 0, -0.14);
        pelvis.set(0, 0.54, 0.02);
        footL.set(0.18, 0.035, 0.38); footR.set(-0.18, 0.035, 0.38);
        kneePoleL.set(0.15, 0.95, 0.50); kneePoleR.set(-0.15, 0.95, 0.50);
      } else {
        pelvis.set(0, 0.48, 0.0);
        footL.set(0.18, 0.035, 0.36); footR.set(-0.16, 0.04, -0.46);
        kneePoleR.set(0, -1.0, 0.2);
      }
      chest.set(0, pelvis.y + 0.48, -0.04);
      handL.set(style === "half_kneel" ? 0.20 : 0.42, this.lerp(1.62, 1.04, pull), this.lerp(0.18, 0.12, pull));
      handR.set(style === "half_kneel" ? -0.22 : -0.42, style === "half_kneel" ? 0.72 : this.lerp(1.62, 1.04, pull), 0.14);
      elbPoleL.set(0.5, -0.4, 0.3); elbPoleR.set(-0.5, -0.4, 0.3);
      P.cableGrp.visible = true;
      P.cableGrp.userData.cPostL.position.set(0, 1.1, 0.55); P.cableGrp.userData.cPostR.visible = false;
      const pdAncL = this.v3(style === "half_kneel" ? 0.18 : 0.35, 2.2, 0.38);
      this.placeLimb(P.cableGrp.userData.cLineL, pdAncL, handL, 1);
      if (style !== "half_kneel") {
        P.cableGrp.userData.cLineR.visible = true;
        this.placeLimb(P.cableGrp.userData.cLineR, this.v3(-0.35, 2.2, 0.38), handR, 1);
        P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: pdAncL, to: "palmL", sc: 1 }, { line: "cLineR", from: this.v3(-0.35, 2.2, 0.38), to: "palmR", sc: 1 }];
      } else {
        P.cableGrp.userData.cLineR.visible = false;
        P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: pdAncL, to: "palmL", sc: 1 }];
      }
      metric = "肘贴体侧向裤袋拉";
    } else if (rig === "row") {
      const w = this.tempoWave(p, 0.36, 0.54, 0.90); const pull = 1 - w.val;
      pulseAmt = 0.25 + pull * 0.75;
      if (style === "seated_cable") {
        P.bench.visible = true; P.bench.position.set(0, 0, -0.18); camTargetY = 0.85;
        pelvis.set(0, 0.54, -0.06);
        const lean = this.lerp(0.16, -0.06, pull);
        chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
        footL.set(0.16, 0.22, 0.62); footR.set(-0.16, 0.22, 0.62);
        kneePoleL.set(0.14, 1.0, 0.3); kneePoleR.set(-0.14, 1.0, 0.3);
        const hZ = this.lerp(chest.z + 0.52, chest.z + 0.14, pull);
        const hY = this.lerp(chest.y - 0.12, chest.y - 0.18, pull);
        handL.set(0.16, hY, hZ); handR.set(-0.16, hY, hZ);
        elbPoleL.set(0.55, -0.2, -0.8); elbPoleR.set(-0.55, -0.2, -0.8);
        P.cableGrp.visible = true; P.cableGrp.userData.cPostL.position.set(0, 1.1, 1.12); P.cableGrp.userData.cPostR.visible = false;
        this.placeLimb(P.cableGrp.userData.cLineL, this.v3(0.08, 0.76, 1.10), handL, 1);
        this.placeLimb(P.cableGrp.userData.cLineR, this.v3(-0.08, 0.76, 1.10), handR, 1);
        P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: this.v3(0.08, 0.76, 1.10), to: "palmL", sc: 1 }, { line: "cLineR", from: this.v3(-0.08, 0.76, 1.10), to: "palmR", sc: 1 }];
        stage = pull > 0.8 ? "PEAK SQUEEZE 顶峰夹背" : w.stage; stageCol = w.color;
        metric = "坐姿水平拉 · 沉肩夹背";
      } else if (style === "chest_sup") {
        // Chest-Supported Row: lying PRONE on 35° incline bench!
        const inc = 0.60;
        P.bench.visible = true; P.bench.position.set(0, 0, 0); P.bench.rotation.y = Math.PI;
        P.bench.userData.backPivot.rotation.x = inc; camTargetY = 0.72;
        pelvis.set(0, 0.55, -0.10);
        chest.set(0, pelvis.y + Math.sin(inc) * 0.48, pelvis.z + Math.cos(inc) * 0.48);
        torsoFwd.set(0, -Math.cos(inc), Math.sin(inc)).normalize();
        footL.set(0.18, 0.035, -0.78); footR.set(-0.18, 0.035, -0.78);
        kneePoleL.set(0.1, -0.5, 0.5); kneePoleR.set(-0.1, -0.5, 0.5);
        const hY = this.lerp(chest.y - 0.50, pelvis.y + 0.06, pull);
        const hZ = this.lerp(chest.z + 0.06, pelvis.z + 0.14, pull);
        handL.set(0.28, hY, hZ); handR.set(-0.28, hY, hZ);
        elbPoleL.set(0.35, 0.9, -0.5); elbPoleR.set(-0.35, 0.9, -0.5);
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, Math.PI / 2, 0);
        P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, Math.PI / 2, 0);
        stage = pull > 0.8 ? "CHEST-SUPPORTED 胸贴斜凳划船" : w.stage; stageCol = w.color;
        metric = "零下背代偿 · 1.5s顶峰夹背";
      } else {
        stage = w.stage; stageCol = w.color;
        const lean = style === "pendlay" ? 1.32 : (style === "db_1arm" ? 1.18 : 0.94);
        pelvis.set(0, style === "db_1arm" ? 0.80 : 0.84, -0.18);
        chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
        footL.set(0.22, 0.035, 0.02); footR.set(-0.18, 0.035, style === "db_1arm" || style === "landmine" ? -0.22 : 0.06);
        const hY = this.lerp(chest.y - 0.48, pelvis.y - 0.02, pull);
        const hZ = this.lerp(chest.z + 0.08, pelvis.z + 0.16, pull);
        if (style === "db_1arm") {
          P.bench.visible = true; P.bench.position.set(-0.26, 0, 0.18);
          handL.set(0.24, hY, hZ); handR.set(-0.22, 0.49, 0.34);
          P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, Math.PI / 2, 0);
          metric = "3-POINT BENCH 支撑单臂划船";
        } else if (style === "landmine") {
          handL.set(0.22, hY, hZ); handR.set(-0.22, 0.68, 0.22);
          P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, Math.PI / 2, 0);
          metric = "弧线拉向髋部";
        } else {
          handL.set(0.32, hY, hZ); handR.set(-0.32, hY, hZ);
          P.barbell.visible = true; P.barbell.position.set(0, hY, hZ); P.barbell.rotation.set(0, 0, 0);
          metric = "弧线拉向髋部";
        }
        elbPoleL.set(0.4, 0.8, -0.6); elbPoleR.set(-0.4, 0.8, -0.6);
      }
    } else if (rig === "pullover") {
      const w = this.tempoWave(p, 0.46, 0.58, 0.90); const st = w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + st * 0.7;
      if (style === "machine") {
        // Seated Machine Lat Pullover (zero grip fatigue, elbows sweep overhead -> abdomen!)
        P.legMachine.visible = true; P.legMachine.userData.lmRoller.visible = false; camTargetY = 1.05;
        pelvis.set(0, 0.78, -0.02); chest.set(0, 1.24, -0.06);
        footL.set(0.16, 0.035, 0.36); footR.set(-0.16, 0.035, 0.36);
        kneePoleL.set(0.15, 0.95, 0.5); kneePoleR.set(-0.15, 0.95, 0.5);
        const a = this.lerp(-0.95, 1.75, st); // -0.95 = pulled down to abdomen; +1.75 = stretched overhead
        handL.set(0.26, chest.y + 0.06 + Math.sin(a) * 0.46, chest.z + Math.cos(a) * 0.46);
        handR.set(-0.26, handL.y, handL.z);
        elbPoleL.set(0.3, -0.6, 0.8); elbPoleR.set(-0.3, -0.6, 0.8);
        stage = st < 0.15 ? "MACHINE PULLOVER 坐姿肘垫拉举" : w.stage;
        metric = "零握力耗损 · 纯背阔孤立";
      } else if (style === "cable") {
        pelvis.set(0, 0.90, -0.12); chest.set(0, 1.34, 0.06);
        const a = this.lerp(-1.32, 0.25, st);
        handL.set(0.20, chest.y + Math.sin(a) * 0.54, chest.z + Math.cos(a) * 0.54);
        handR.set(-0.20, handL.y, handL.z);
        P.cableGrp.visible = true; P.cableGrp.userData.cPostL.position.set(0, 1.1, 1.05); P.cableGrp.userData.cPostR.visible = false;
        this.placeLimb(P.cableGrp.userData.cLineL, this.v3(0.18, 2.05, 1.0), handL, 1);
        this.placeLimb(P.cableGrp.userData.cLineR, this.v3(-0.18, 2.05, 1.0), handR, 1);
        P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: this.v3(0.18, 2.05, 1.0), to: "palmL", sc: 1 }, { line: "cLineR", from: this.v3(-0.18, 2.05, 1.0), to: "palmR", sc: 1 }];
        metric = "背阔全行程拉伸";
      } else {
        P.bench.visible = true; P.bench.position.set(0, 0, 0); P.bench.userData.backPivot.rotation.x = 0; camTargetY = 0.7;
        pelvis.set(0, 0.54, 0.18); chest.set(0, 0.54, -0.30); torsoFwd.set(0, 1, 0);
        footL.set(0.22, 0.035, 0.56); footR.set(-0.22, 0.035, 0.56);
        kneePoleL.set(0.20, 1.0, 0.2); kneePoleR.set(-0.20, 1.0, 0.2);
        elbPoleL.set(0.6, -0.5, 0.2); elbPoleR.set(-0.6, -0.5, 0.2);
        const a = this.lerp(Math.PI / 2, Math.PI * 1.06, st);
        handL.set(0.10, chest.y + Math.sin(a) * 0.56, chest.z + Math.cos(a) * 0.56);
        handR.set(-0.10, handL.y, handL.z);
        P.dbL.visible = true; P.dbL.position.set(0, handL.y, handL.z); P.dbL.rotation.set(0, Math.PI / 2, 0);
        metric = "背阔全行程拉伸";
      }
    } else if (rig === "rings") {
      P.rings.visible = true; camTargetY = 1.42;
      if (style === "support") {
        stage = "RTO 外旋静力撑起"; stageCol = "#10b981"; pulseAmt = 0.65;
        handL.set(0.30, 1.24, 0); handR.set(-0.30, 1.24, 0);
        chest.set(0, 1.66, 0); pelvis.set(0, 1.18, 0);
        footL.set(0.10, 0.34, 0); footR.set(-0.10, 0.34, 0);
        metric = "锁肘沉肩 20–30s";
      } else {
        const rot = (Math.sin(p * Math.PI * 2 - Math.PI / 2) + 1) * 0.5;
        stage = rot > 0.72 ? "GERMAN HANG 伸展" : "CONTROLLED FLIP"; stageCol = "#38bdf8"; pulseAmt = 0.4 + rot * 0.6;
        P.rings.position.y = 0.62; camTargetY = 1.48;
        const ringY = 1.86;
        handL.set(0.30, ringY, 0); handR.set(-0.30, ringY, 0);
        // Smooth tucked somersault from upright hang (ang=-PI/2) through invert (+PI/2) to German Hang (+1.28*PI)
        const ang = this.lerp(-Math.PI * 0.5, Math.PI * 1.15, rot);
        chest.set(0, ringY - 0.52, 0);
        pelvis.set(0, chest.y + Math.sin(ang) * 0.48, chest.z + Math.cos(ang) * 0.48);
        // Continuous torsoFwd orthogonal to torsoUp=(chest-pelvis) so shL/shR NEVER flip/cross!
        torsoFwd.set(0, Math.cos(ang), -Math.sin(ang)).normalize();
        const tuckLen = this.lerp(0.68, 0.42, Math.sin(rot * Math.PI));
        footL.set(0.12, Math.max(0.10, pelvis.y + Math.sin(ang - 0.35) * tuckLen), pelvis.z + Math.cos(ang - 0.35) * tuckLen);
        footR.set(-0.12, footL.y, footL.z);
        kneePoleL.set(0, Math.cos(ang), -Math.sin(ang)); kneePoleR.copy(kneePoleL);
        elbPoleL.set(0.3, -0.2, -0.5); elbPoleR.set(-0.3, -0.2, -0.5);
        metric = "肩前囊深度可控伸展";
      }
    } else if (rig === "curl") {
      const w = this.tempoWave(p, 0.36, 0.50, 0.90); const fl = 1 - w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + fl * 0.7;
      if (style === "incline") {
        // 45° Incline Dumbbell Curl: seated reclined, upper arms hanging vertically BEHIND torso!
        const inc = 0.82;
        P.bench.visible = true; P.bench.position.set(0, 0, 0); P.bench.userData.backPivot.rotation.x = inc; camTargetY = 0.78;
        pelvis.set(0, 0.54, 0.14);
        chest.set(0, 0.54 + Math.sin(inc) * 0.48, 0.14 - Math.cos(inc) * 0.48);
        torsoFwd.set(0, Math.cos(inc), Math.sin(inc)).normalize();
        footL.set(0.20, 0.035, 0.52); footR.set(-0.20, 0.035, 0.52);
        const elbY = chest.y - 0.26, elbZ = chest.z - 0.03;
        const a = this.lerp(-1.40, 0.92, fl);
        handL.set(0.25, elbY + Math.sin(a) * 0.26, elbZ + Math.cos(a) * 0.26);
        handR.set(-0.27, handL.y, handL.z);
        elbPoleL.set(0.1, -0.7, -0.8); elbPoleR.set(-0.1, -0.7, -0.8);
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, 0, 0);
        P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, 0, 0);
        stage = fl < 0.15 ? "INCLINE STRETCH 长头深度拉伸" : w.stage;
        metric = "大臂垂于躯干后侧 · 3s离心";
      } else {
        const elbZ = style === "bayesian" ? -0.10 : 0.02;
        const a = this.lerp(-1.38, 0.88, fl);
        handL.set(0.25, 1.16 + Math.sin(a) * 0.27, elbZ + Math.cos(a) * 0.27);
        handR.set(-0.26, style === "bayesian" ? 0.96 : handL.y, style === "bayesian" ? 0.04 : handL.z);
        elbPoleL.set(0.1, -0.4, -1); elbPoleR.set(-0.1, -0.4, -1);
        if (style === "bayesian") {
          P.cableGrp.visible = true; P.cableGrp.userData.cPostL.position.set(0.3, 1.1, -0.95); P.cableGrp.userData.cPostR.visible = false; P.cableGrp.userData.cLineR.visible = false;
          this.placeLimb(P.cableGrp.userData.cLineL, this.v3(0.3, 0.65, -0.95), handL, 1);
          P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: this.v3(0.3, 0.65, -0.95), to: "palmL", sc: 1 }];
        } else {
          P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, style === "hammer" ? Math.PI / 2 : 0, 0);
          P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, style === "hammer" ? Math.PI / 2 : 0, 0);
        }
        metric = "锁定大臂 · 离心3s";
      }
    } else if (rig === "triceps") {
      const w = this.tempoWave(p, 0.36, 0.50, 0.90); const ext = 1 - w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + ext * 0.7;
      P.cableGrp.visible = true; P.cableGrp.userData.cPostR.visible = false;
      if (style === "overhead") {
        const a = this.lerp(2.5, 0.4, ext);
        handL.set(0.12, 1.68 + Math.sin(a) * 0.26, 0.14 + Math.cos(a) * 0.26);
        handR.set(-0.12, handL.y, handL.z);
        elbPoleL.set(0.1, 1, 0.5); elbPoleR.set(-0.1, 1, 0.5);
        P.cableGrp.userData.cPostL.position.set(0, 1.1, -0.95);
        this.placeLimb(P.cableGrp.userData.cLineL, this.v3(0, 1.1, -0.95), handL, 1);
        this.placeLimb(P.cableGrp.userData.cLineR, this.v3(0, 1.1, -0.95), handR, 1);
        P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: this.v3(0, 1.1, -0.95), to: "palmL", sc: 1 }, { line: "cLineR", from: this.v3(0, 1.1, -0.95), to: "palmR", sc: 1 }];
      } else {
        const a = this.lerp(0.55, -1.38, ext);
        handL.set(0.18, 1.18 + Math.sin(a) * 0.26, 0.10 + Math.cos(a) * 0.26);
        handR.set(-0.16, handL.y, handL.z);
        P.cableGrp.userData.cPostL.position.set(0, 1.1, 0.95);
        this.placeLimb(P.cableGrp.userData.cLineL, this.v3(0, 2.05, 0.90), handL, 1);
        this.placeLimb(P.cableGrp.userData.cLineR, this.v3(0, 2.05, 0.90), handR, 1);
        P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: this.v3(0, 2.05, 0.90), to: "palmL", sc: 1 }, { line: "cLineR", from: this.v3(0, 2.05, 0.90), to: "palmR", sc: 1 }];
      }
      metric = "锁定肘位孤立三头";
    } else if (rig === "patellar_iso") {
      const pulse = (Math.sin(p * Math.PI * 4) + 1) * 0.5;
      const vib = Math.sin(p * Math.PI * 36) * 0.004;
      stage = "ISOMETRIC 静力锁死 45s"; stageCol = "#10b981"; pulseAmt = 0.55 + pulse * 0.45; camTargetY = 0.82;
      P.legMachine.visible = true;
      P.legMachine.userData.sector.visible = true;
      pelvis.set(0, 0.78, -0.02); chest.set(0, 1.24, -0.10);
      handL.set(0.28, 0.74, 0.04); handR.set(-0.28, 0.74, 0.04);
      // Exact 65° knee flexion from horizontal!
      const flexRad = 65 * Math.PI / 180;
      const kZ = 0.34, kY = 0.76;
      footL.set(0.13, kY - Math.sin(flexRad) * 0.43, kZ + Math.cos(flexRad) * 0.43 + vib);
      footR.set(-0.13, footL.y, footL.z);
      kneePoleL.set(0, 1, 0.6); kneePoleR.set(0, 1, 0.6);
      P.legMachine.userData.lmRoller.position.set(0, footL.y + 0.03, footL.z + 0.08);
      metric = "★ 精确 65° 屈膝 · 75% MVC";
    } else if (rig === "leg_curl") {
      const w = this.tempoWave(p, 0.36, 0.54, 0.90); const c = 1 - w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + c * 0.7; camTargetY = 0.72;
      if (style === "seated") {
        P.legMachine.visible = true; P.legMachine.userData.sector.visible = false;
        pelvis.set(0, 0.78, -0.02); chest.set(0, 1.24, -0.08);
        handL.set(0.28, 0.74, 0.06); handR.set(-0.28, 0.74, 0.06);
        const a = this.lerp(0.22, 1.92, c);
        footL.set(0.13, 0.76 - Math.sin(a) * 0.43, 0.34 + Math.cos(a) * 0.43);
        footR.set(-0.13, footL.y, footL.z);
        kneePoleL.set(0.10, 1.0, 0.60); kneePoleR.set(-0.10, 1.0, 0.60);
        P.legMachine.userData.lmRoller.position.set(0, footL.y - 0.04, footL.z - 0.06);
      } else {
        P.bench.visible = true; P.bench.position.set(0, 0, -0.1); P.bench.userData.backPivot.rotation.x = 0;
        chest.set(0, 0.54, 0.22); pelvis.set(0, 0.54, -0.24); torsoFwd.set(0, -1, 0);
        handL.set(0.20, 0.44, 0.48); handR.set(-0.20, 0.44, 0.48);
        elbPoleL.set(0.8, -0.3, 0.2); elbPoleR.set(-0.8, -0.3, 0.2);
        const a = this.lerp(0.15, 2.05, c);
        footL.set(0.13, 0.54 + Math.sin(a) * 0.43, -0.66 - Math.cos(a) * 0.43);
        footR.set(-0.13, footL.y, footL.z);
        kneePoleL.set(0, -1, 0); kneePoleR.set(0, -1, 0);
      }
      metric = "骨盆压紧垫面 · 勾脚尖";
    } else if (rig === "atg_split") {
      const w = this.tempoWave(p, 0.46, 0.60, 0.90); const d = w.val;
      pulseAmt = 0.3 + d * 0.7;
      if (style === "couch") {
        // ATG Couch Stretch: rear knee ON FLOOR, rear shin vertical up against box/wall, upright torso!
        const pulse = (Math.sin(p * Math.PI * 2 - Math.PI / 2) + 1) * 0.5;
        P.plyoBox.visible = true; P.plyoBox.position.set(0, 0.06, -0.64); P.plyoBox.scale.set(1, 1.35, 0.85);
        camTargetY = 0.62;
        pelvis.set(0, 0.48, this.lerp(-0.18, -0.08, pulse));
        chest.set(0, pelvis.y + 0.48, pelvis.z - 0.02);
        footL.set(0.16, 0.035, 0.34);
        footR.set(-0.14, 0.45, -0.52); // rear foot propped UP on vertical wall/box!
        kneePoleL.set(0.1, 0.5, 1.0); kneePoleR.set(0, -1.0, 0.2); // rear knee pressed DOWN to floor!
        handL.set(0.18, 0.62, 0.14); handR.set(-0.18, 0.58, -0.02);
        stage = "COUCH STRETCH 骨盆后倾开髋"; stageCol = "#10b981";
        metric = "后膝落地 · 挤压后臀不塌腰";
      } else if (style === "ankle") {
        // Half-Kneeling Knee-to-Wall Ankle Dorsiflexion (Auto-ghosting wall never blocks camera!)
        P.reboundWall.visible = true; P.reboundWall.position.set(0, 0, -0.60); P.reboundWall.scale.set(0.75, 0.72, 1);
        camTargetY = 0.58;
        pelvis.set(0, 0.48, this.lerp(-0.20, 0.06, d));
        chest.set(0, 0.94, pelvis.z + this.lerp(0.02, 0.14, d));
        footL.set(0.15, 0.035, 0.34); // front heel glued FLAT on floor!
        footR.set(-0.15, 0.04, -0.66);
        kneePoleL.set(0.1, 0.2, 1.0); kneePoleR.set(0, -1.0, 0.2);
        handL.set(0.18, 0.62, chest.z + 0.24); handR.set(-0.18, 0.62, chest.z + 0.24);
        stage = d > 0.7 ? "ANKLE DRIVE 膝过脚尖背屈" : w.stage; stageCol = "#10b981";
        metric = "脚跟死贴地面 · 2s末端停顿";
      } else if (style === "poliquin") {
        // ATG Poliquin Step-Up: standing ON elevated slant step, free leg straight forward kissing heel!
        P.slantBoard.visible = true; P.slantBoard.position.set(0, 0, -0.34); P.slantBoard.userData.wedge.visible = true;
        P.slantBoard.userData.sled.visible = false; P.slantBoard.userData.sledPlate.visible = false; P.slantBoard.userData.sledRope.visible = false;
        footL.set(0.12, 0.15, 0.02);
        pelvis.set(0.03, this.lerp(1.00, 0.77, d), this.lerp(-0.02, 0.04, d));
        chest.set(0.03, pelvis.y + 0.48, pelvis.z + this.lerp(0.02, 0.08, d));
        footR.set(-0.15, this.lerp(0.24, 0.035, d), this.lerp(0.30, 0.46, d));
        handL.set(0.25, chest.y - 0.46, chest.z + 0.06); handR.set(-0.25, chest.y - 0.46, chest.z + 0.06);
        stage = d > 0.75 ? "POLIQUIN STEP 轻点脚跟" : w.stage; stageCol = w.color;
        metric = "V.M.O 孤立 · 自由腿勾脚尖";
      } else {
        stage = w.stage; stageCol = w.color;
        if (style === "atg") {
          P.slantBoard.visible = true; P.slantBoard.userData.wedge.visible = true;
          P.slantBoard.userData.sled.visible = false; P.slantBoard.userData.sledPlate.visible = false; P.slantBoard.userData.sledRope.visible = false;
        } else if (style === "bulgarian") {
          P.plyoBox.visible = true; P.plyoBox.position.set(0, 0, -0.62); P.plyoBox.userData.ring.visible = false;
        }
        footL.set(0.14, style === "atg" ? 0.13 : 0.035, 0.36);
        footR.set(-0.14, style === "bulgarian" ? 0.36 : 0.04, style === "bulgarian" ? -0.50 : -0.44);
        pelvis.set(0, this.lerp(0.84, 0.44, d), this.lerp(-0.06, 0.22, d));
        chest.set(0, pelvis.y + 0.48, pelvis.z + 0.04);
        handL.set(0.26, chest.y - 0.50, chest.z + 0.02); handR.set(-0.26, chest.y - 0.50, chest.z + 0.02);
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, Math.PI / 2, 0);
        P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, Math.PI / 2, 0);
        metric = "前膝过脚尖 · 全屈膝";
      }
    } else if (rig === "atg_sled") {
      const s = Math.sin(p * Math.PI * 4);
      stage = "CONCENTRIC 倒走滑液灌注"; stageCol = "#10b981"; pulseAmt = 0.6;
      P.slantBoard.visible = true; P.slantBoard.userData.wedge.visible = false;
      P.slantBoard.userData.sled.visible = true; P.slantBoard.userData.sledPlate.visible = true; P.slantBoard.userData.sledRope.visible = true;
      pelvis.set(0, 0.86, -0.10); chest.set(0, 1.32, -0.26);
      footL.set(0.14, 0.035 + Math.max(0, -s) * 0.10, s * 0.30);
      footR.set(-0.14, 0.035 + Math.max(0, s) * 0.10, -s * 0.30);
      handL.set(0.24, 0.92, -0.18 - s * 0.16); handR.set(-0.24, 0.92, -0.18 + s * 0.16);
      this.placeLimb(P.slantBoard.userData.sledRope, pelvis, this.v3(0, 0.08, 0.78), 1);
      metric = "无离心 · 零 DOMS 热身";
    } else if (rig === "reverse_squat") {
      const w = this.tempoWave(p, 0.38, 0.54, 0.90); const pull = 1 - w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + pull * 0.7; camTargetY = 0.36;
      chest.set(0, 0.16, -0.45); pelvis.set(0, 0.14, 0.02); torsoFwd.set(0, 1, 0);
      handL.set(0.32, 0.05, -0.02); handR.set(-0.32, 0.05, -0.02);
      elbPoleL.set(0.6, 0.1, -0.5); elbPoleR.set(-0.6, 0.1, -0.5);
      footL.set(0.12, this.lerp(0.14, 0.44, pull), this.lerp(0.84, 0.24, pull));
      footR.set(-0.12, footL.y, footL.z);
      kneePoleL.set(0, 1, 0); kneePoleR.set(0, 1, 0);
      P.cableGrp.visible = true; P.cableGrp.userData.cPostL.position.set(0, 1.1, 1.15); P.cableGrp.userData.cPostR.visible = false;
      this.placeLimb(P.cableGrp.userData.cLineL, this.v3(0.12, 0.18, 1.15), footL, 1);
      this.placeLimb(P.cableGrp.userData.cLineR, this.v3(-0.12, 0.18, 1.15), footR, 1);
      P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: this.v3(0.12, 0.18, 1.15), to: "footL", sc: 1 }, { line: "cLineR", from: this.v3(-0.12, 0.18, 1.15), to: "footR", sc: 1 }];
      metric = "强化髋屈肌踩高脚";
    } else if (rig === "calf") {
      const lift = p < 0.28 ? this.smooth(p / 0.28) : (p < 0.38 ? 1 : 1 - this.smooth((p - 0.38) / 0.62) * 1.25);
      pulseAmt = 0.4 + Math.abs(lift) * 0.55;
      if (style === "seated") {
        // Seated Soleus Calf Raise: seated on bench, 90° knees, barbell pad on thighs!
        P.bench.visible = true; P.bench.position.set(0, 0, -0.16); camTargetY = 0.72;
        P.plyoBox.visible = true; P.plyoBox.position.set(0, -0.22, 0.42); P.plyoBox.scale.set(0.9, 0.4, 0.45);
        const dy = lift * 0.07;
        pelvis.set(0, 0.54, -0.02); chest.set(0, 1.02, -0.02);
        footL.set(0.14, 0.11 + dy, 0.38); footR.set(-0.14, 0.11 + dy, 0.38);
        kneePoleL.set(0.1, 1.0, 0.5); kneePoleR.set(-0.1, 1.0, 0.5);
        handL.set(0.24, 0.66 + dy, 0.34); handR.set(-0.24, 0.66 + dy, 0.34);
        P.barbell.visible = true; P.barbell.position.set(0, 0.64 + dy, 0.32); P.barbell.rotation.set(0, 0, 0);
        stage = p >= 0.38 ? "SEATED SOLEUS 坐姿比目鱼肌" : "CONCENTRIC 抬踵"; stageCol = p >= 0.38 ? "#f59e0b" : "#10b981";
        metric = "屈膝90° · 2s底端跟腱拉伸";
      } else {
        stage = p >= 0.38 ? "SLOW ECCENTRIC 4.5s 离心" : "CONCENTRIC 抬踵"; stageCol = p >= 0.38 ? "#f59e0b" : "#10b981";
        P.plyoBox.visible = true; P.plyoBox.position.set(0, -0.20, 0.08);
        const dy = lift * 0.09;
        if (style === "kot") {
          pelvis.set(0, 0.80 + dy, -0.06); chest.set(0, pelvis.y + 0.45, 0.10);
          footL.set(0.14, 0.14 + dy * 0.5, 0.02); footR.set(-0.14, 0.14 + dy * 0.5, 0.02);
          kneePoleL.set(0.1, 0.1, 1.0); kneePoleR.set(-0.1, 0.1, 1.0);
          handL.set(0.24, 1.24, 0.54); handR.set(-0.24, 1.24, 0.54);
          metric = "前膝过脚尖 · 全屈膝";
        } else {
          pelvis.set(0, 0.94 + dy, 0); chest.set(0, pelvis.y + 0.48, 0.02);
          handL.set(0.26, chest.y - 0.48, 0.06); handR.set(-0.26, chest.y - 0.48, 0.06);
          footL.set(0.13, 0.14 + dy * 0.5, 0.04); footR.set(-0.13, 0.34, -0.14);
          metric = "Alfredson 4.5s 护跟腱";
        }
      }
    } else if (rig === "tibialis") {
      const w = this.tempoWave(p, 0.38, 0.56, 0.90); const lift = 1 - w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.35 + lift * 0.65;
      P.reboundWall.visible = true; P.reboundWall.position.set(0, 0, -1.61);
      pelvis.set(0, 0.85, -0.21); chest.set(0, 1.33, -0.23);
      handL.set(0.25, 0.84, -0.18); handR.set(-0.25, 0.84, -0.18);
      footL.set(0.14, 0.035 + lift * 0.065, 0.15); footR.set(-0.14, 0.035 + lift * 0.065, 0.15);
      metric = "锁膝极致勾脚尖";
    } else if (rig === "wrist") {
      // Kneeling behind flat bench so BOTH forearms rest FLUSH on bench top, wrists hanging over front edge!
      const drop = p < 0.25 ? 1 - this.smooth(p / 0.25) : this.smooth((p - 0.25) / 0.75);
      pulseAmt = 0.45 + drop * 0.55; camTargetY = 0.58;
      // Turn flat bench sideways across X so knees stay cleanly behind bench and wrists overhang front edge!
      P.bench.visible = true; P.bench.position.set(0.12, 0, 0.14); P.bench.rotation.y = Math.PI / 2;
      pelvis.set(0, 0.44, -0.42); chest.set(0, 0.74, -0.16);
      footL.set(0.16, 0.04, -0.76); footR.set(-0.16, 0.04, -0.76);
      kneePoleL.set(0.1, -1.0, 0.3); kneePoleR.set(-0.1, -1.0, 0.3);
      // Lock elbows directly onto bench pad surface (y = 0.51), forearms horizontal forward to front edge (z = 0.29)!
      elbLOverride = this.v3(0.17, 0.51, 0.03);
      elbROverride = this.v3(-0.17, 0.51, 0.03);
      const wristL = this.v3(0.17, 0.51, 0.29);
      const wristR = this.v3(-0.17, 0.51, 0.29);
      focusCam = { tx: 0.04, ty: 0.54, tz: 0.22, az: 0.62, pol: 1.18, r: 1.38 };

      if (style === "hammer") {
        // Forearm 180° Pronation <-> Supination around forearm longitudinal axis!
        const rotAng = Math.sin(p * Math.PI * 2) * 1.45;
        const rotVel = Math.cos(p * Math.PI * 2);
        handL.copy(wristL); handR.copy(wristR);
        const dbPosL = this.v3(wristL.x + Math.sin(rotAng) * 0.055, wristL.y + Math.cos(rotAng) * 0.055, wristL.z + 0.03);
        P.dbL.visible = true; P.dbL.position.copy(dbPosL); P.dbL.rotation.set(0, 0, -rotAng);
        P.dbR.visible = true; P.dbR.position.set(wristR.x - Math.sin(rotAng) * 0.055, wristR.y + Math.cos(rotAng) * 0.055, wristR.z + 0.03); P.dbR.rotation.set(0, 0, rotAng);
        stage = rotVel >= 0 ? "PRONATION 旋前慢控" : "SUPINATION 旋后慢控"; stageCol = rotVel >= 0 ? "#f59e0b" : "#38bdf8";
        metric = `前臂旋转 ${Math.round(rotAng * 57.3)}°`;
        const arcPts = [];
        for (let i = 0; i <= 16; i++) {
          const a = this.lerp(-1.45, 1.45, i / 16);
          arcPts.push(this.v3(wristL.x + Math.sin(a) * 0.095, wristL.y + Math.cos(a) * 0.095, wristL.z + 0.03));
        }
        kinSpec = {
          joint: "尺桡关节 (前臂轴向 180° 旋前↔旋后)", jointEn: "Forearm (Axial Pronation ↔ Supination)",
          anchor: "肘部紧贴凳面不离垫", anchorEn: "Elbows Pinned Flat on Bench",
          moveJoints: [wristL], lockJoints: [elbLOverride],
          axis: [elbLOverride, wristL], axialSpin: true, spinSign: rotVel >= 0 ? -1 : 1,
          arcPts, arrowPos: dbPosL,
          arrowDir: this.v3(Math.cos(rotAng) * (rotVel >= 0 ? 1 : -1), -Math.sin(rotAng) * (rotVel >= 0 ? 1 : -1), 0),
          arrowColor: stageCol
        };
      } else {
        const isExt = style === "ext";
        const wAng = this.lerp(0.65, -0.78, drop); // +37° wrist up -> -45° wrist down over bench edge!
        const dbPosL = this.v3(wristL.x, wristL.y + Math.sin(wAng) * 0.11, wristL.z + Math.cos(wAng) * 0.09);
        const dbPosR = this.v3(wristR.x, wristR.y + Math.sin(wAng) * 0.11, wristR.z + Math.cos(wAng) * 0.09);
        handL.set(wristL.x, wristL.y + Math.sin(wAng) * 0.05, wristL.z + 0.02);
        handR.set(wristR.x, wristR.y + Math.sin(wAng) * 0.05, wristR.z + 0.02);
        P.dbL.visible = true; P.dbL.position.copy(dbPosL); P.dbL.rotation.set(-wAng, 0, 0);
        P.dbR.visible = true; P.dbR.position.copy(dbPosR); P.dbR.rotation.set(-wAng, 0, 0);
        stage = p >= 0.25 ? "ECCENTRIC 4.0s 慢离心" : "ASSISTED LIFT 辅助抬起"; stageCol = p >= 0.25 ? "#f59e0b" : "#10b981";
        metric = isExt ? "掌心朝下 · 4s 极慢腕伸离心" : "掌心朝上 · 4s 极慢腕屈离心";
        const arcPts = [];
        for (let i = 0; i <= 14; i++) {
          const a = this.lerp(0.65, -0.78, i / 14);
          arcPts.push(this.v3(wristL.x, wristL.y + Math.sin(a) * 0.13, wristL.z + Math.cos(a) * 0.11));
        }
        kinSpec = {
          joint: isExt ? "腕关节 (掌心朝下 · 纯腕背伸离心)" : "腕关节 (掌心朝上 · 纯腕屈曲离心)",
          jointEn: isExt ? "Wrist Joint (Palm-Down Ext Eccentric)" : "Wrist Joint (Palm-Up Flex Eccentric)",
          anchor: "前臂平贴凳面 · 仅手腕悬空", anchorEn: "Forearms Flat on Bench · Wrists Over Edge",
          moveJoints: [wristL], lockJoints: [elbLOverride],
          axis: [this.v3(wristL.x - 0.10, wristL.y, wristL.z), this.v3(wristL.x + 0.10, wristL.y, wristL.z)],
          arcPts, arrowPos: dbPosL,
          arrowDir: this.v3(0, p >= 0.25 ? -1 : 1, 0),
          arrowColor: stageCol
        };
      }
    } else if (rig === "ext_rotation") {
      // TRUE ANATOMICAL ATG KNEE-SUPPORTED DUMBBELL EXTERNAL ROTATION:
      // 1. Seated on flat bench, right foot on floor, LEFT FOOT FLAT UP ON THE BENCH!
      // 2. LEFT ELBOW LOCKED DEAD-CENTER ON TOP OF LEFT KNEE (0.00m horizontal drift, elbow strictly 90.0°!)
      // 3. PURE GLENOHUMERAL AXIAL ROTATION around the forward-pointing humerus axis:
      //    - TOP (External Rotation 0°): Forearm points STRAIGHT UP (12 o'clock)
      //    - BOTTOM (Internal Rotation 95°): Forearm sweeps INWARD ACROSS THE CHEST/TORSO (3 o'clock) — NOT elbow extension!
      const isEcc = p < 0.62;
      const isHold = p >= 0.62 && p < 0.72;
      const ecc = isEcc ? this.smooth(p / 0.62) : (isHold ? 1.0 : 1.0 - this.smooth((p - 0.72) / 0.28));
      stage = isEcc ? "ECCENTRIC 4.0s 慢离心下放" : (isHold ? "BOTTOM PAUSE 底部停顿" : "EXTERNAL ROTATION 外旋顶峰");
      stageCol = isEcc ? "#f59e0b" : (isHold ? "#38bdf8" : "#10b981");
      pulseAmt = 0.35 + (1 - ecc) * 0.65; camTargetY = 0.88;

      P.bench.visible = true; P.bench.position.set(0, 0, 0.12);
      pelvis.set(0, 0.525, -0.05);
      chest.set(0, 0.945, -0.08); // Upright seated torso so humerus rests squarely atop raised knee!

      // Pre-compute exact world shL & hipL to guarantee 100% exact bone lengths & zero floating!
      const tuE = chest.clone().sub(pelvis).normalize();
      const trE = new THREE.Vector3().crossVectors(tuE, this.v3(0, 0, 1)).normalize();
      const shLExact = chest.clone().addScaledVector(trE, 0.20).addScaledVector(tuE, 0.04);
      const hipLExact = pelvis.clone().addScaledVector(trE, 0.105).addScaledVector(tuE, -0.04);

      // Exact Left Knee & Left Foot flat UP ON THE BENCH (y = 0.485)!
      const kneeLPos = hipLExact.clone().add(this.v3(0.20, 0.84, 0.19).sub(hipLExact).normalize().multiplyScalar(L_THIGH));
      const dySh = kneeLPos.y - 0.485;
      footL.set(kneeLPos.x, 0.485, kneeLPos.z + Math.sqrt(Math.max(0.01, L_SHIN * L_SHIN - dySh * dySh)));
      footR.set(-0.28, 0.035, 0.30); // Right foot firmly on floor!
      kneeLOverride = kneeLPos;

      // Lock Left Elbow DIRECTLY ON TOP OF LEFT KNEE (+0.056m skin-to-skin contact), exact L_UARM!
      const elbRaw = kneeLPos.clone().add(this.v3(0, 0.056, 0.01));
      const elbLPos = shLExact.clone().add(elbRaw.sub(shLExact).normalize().multiplyScalar(L_UARM));
      elbLOverride = elbLPos;

      // Pure Axial Rotation Orthonormal Frame perpendicular to Humerus Axis (shL -> elbL)!
      const uHum = elbLPos.clone().sub(shLExact).normalize(); // Forward rotation axis!
      const vUp = this.v3(0, 1, 0).addScaledVector(uHum, -uHum.y).normalize(); // 12 o'clock (Full External Rotation)
      const vIn = new THREE.Vector3().crossVectors(uHum, vUp).normalize();
      if (vIn.x > 0) vIn.negate(); // Points INWARD ACROSS CHEST (-X) for Internal Rotation!

      // Sweep from -6° (slight external peak) -> +98° (inward across torso/lap) around humerus axis!
      const rotDeg = this.lerp(-6, 98, ecc);
      const rotRad = rotDeg * Math.PI / 180;
      const fDir = vUp.clone().multiplyScalar(Math.cos(rotRad)).addScaledVector(vIn, Math.sin(rotRad));
      handL.copy(elbLPos).addScaledVector(fDir, L_FARM);

      // Right hand braced firmly on bench beside right hip
      handR.set(-0.24, 0.49, 0.04);
      elbPoleR.set(-0.5, -0.3, -0.6);

      // Dumbbell shaft aligns along humerus axis (neutral grip — hex plates stay 100% clear of forearm!)
      P.dbL.visible = true;
      P.dbL.position.copy(handL);
      P.dbL.scale.setScalar(0.80);
      const dbZ = new THREE.Vector3().crossVectors(uHum, fDir).normalize();
      const dbMat4 = new THREE.Matrix4().makeBasis(uHum, fDir, dbZ);
      P.dbL.quaternion.setFromRotationMatrix(dbMat4);

      // Build exact 3D circular trajectory arc of the dumbbell in the frontal rotation plane!
      const arcPts = [];
      for (let i = 0; i <= 20; i++) {
        const a = this.lerp(-6, 98, i / 20) * Math.PI / 180;
        arcPts.push(elbLPos.clone().addScaledVector(vUp, Math.cos(a) * L_FARM).addScaledVector(vIn, Math.sin(a) * L_FARM));
      }
      // Tangent direction of hand along the circular arc (+1 during eccentric inward drop, -1 during concentric external lift)
      const tang = vUp.clone().multiplyScalar(-Math.sin(rotRad)).addScaledVector(vIn, Math.cos(rotRad));
      if (!isEcc && !isHold) tang.negate();

      focusCam = { tx: 0.08, ty: 0.90, tz: 0.16, az: 0.42, pol: 1.24, r: 1.62 };
      kinSpec = {
        joint: `肩关节 · 肱骨轴向 外旋↔内旋 (实时 ${Math.round(98 - rotDeg)}°外旋)`,
        jointEn: `Shoulder · Axial Ext ↔ Int Rot (${Math.round(98 - rotDeg)}° Ext)`,
        anchor: "肘锁膝顶 (恒定 90° · 大臂不动)",
        anchorEn: "Elbow Locked on Knee (90° · Humerus Fixed)",
        moveJoints: [shLExact],
        lockJoints: [elbLPos],
        axis: [shLExact, elbLPos],
        axialSpin: true,
        spinSign: isEcc ? 1 : -1,
        arcPts,
        arrowPos: handL.clone().addScaledVector(fDir, 0.06),
        arrowDir: isHold ? null : tang,
        arrowColor: stageCol
      };
      metric = `外旋角: ${Math.round(98 - rotDeg)}° · 肘恒定90°`;
    } else if (rig === "prone_incline") {
      // Prone Chest-Down on Incline Bench: ATG Trap-3 Raise (45°) & Rear Delt Fly (30°)!
      const isTrap = style === "trap3";
      const inc = isTrap ? 0.74 : 0.52;
      const w = this.tempoWave(p, 0.44, 0.62, 0.90); const lift = 1 - w.val;
      stage = lift > 0.82 ? "PEAK SQUEEZE 顶峰挤压" : w.stage; stageCol = w.color;
      pulseAmt = 0.3 + lift * 0.7; camTargetY = 0.76;
      P.bench.visible = true; P.bench.position.set(0, 0, 0); P.bench.rotation.y = Math.PI;
      P.bench.userData.backPivot.rotation.x = inc;
      pelvis.set(0, 0.55, -0.10);
      chest.set(0, pelvis.y + Math.sin(inc) * 0.48, pelvis.z + Math.cos(inc) * 0.48);
      torsoFwd.set(0, -Math.cos(inc), Math.sin(inc)).normalize();
      footL.set(0.16, 0.035, -0.78); footR.set(-0.16, 0.035, -0.78);
      kneePoleL.set(0.1, -0.5, 0.5); kneePoleR.set(-0.1, -0.5, 0.5);
      if (isTrap) {
        // Single-arm 45° Y-angle Trap-3 raise!
        const a = this.lerp(-1.45, inc + 0.16, lift);
        handL.set(this.lerp(0.22, 0.38, lift), chest.y + Math.sin(a) * 0.54, chest.z + Math.cos(a) * 0.54);
        handR.set(-0.22, chest.y - 0.36, chest.z + 0.06);
        elbPoleL.set(0.4, 0.2, -0.3); elbPoleR.set(-0.4, -0.5, -0.4);
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, Math.PI / 2, 0);
        metric = "45°斜凳伏卧 · 拇指朝上Y举";
      } else {
        // Bilateral wide horizontal Rear Delt Reverse Fly!
        const a = this.lerp(-1.42, 0.06, lift);
        handL.set(0.20 + Math.cos(a) * 0.52, chest.y + Math.sin(a) * 0.52, chest.z - 0.02);
        handR.set(-handL.x, handL.y, handL.z);
        elbPoleL.set(0.3, 0.8, -0.3); elbPoleR.set(-0.3, 0.8, -0.3);
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, Math.PI / 2, 0);
        P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, Math.PI / 2, 0);
        metric = "30°胸托斜凳 · 宽弧后束飞鸟";
      }
    } else if (rig === "ytwl") {
      // Standing Resistance Band Y - T - W - L 4-Plane Scapular Circuit!
      camTargetY = 1.22;
      const seg = (p * 4) % 4;
      const idx = Math.floor(seg);
      const wave = Math.sin((seg - idx) * Math.PI);
      pulseAmt = 0.35 + wave * 0.65;
      footL.set(0.18, 0.035, 0.02); footR.set(-0.18, 0.035, 0.02);
      if (idx === 0) {
        // Y: overhead 45° V
        stage = "Y — 下斜方上举"; stageCol = "#38bdf8";
        handL.set(this.lerp(0.24, 0.44, wave), this.lerp(1.10, 1.92, wave), this.lerp(0.22, 0.04, wave));
        handR.set(-handL.x, handL.y, handL.z);
        elbPoleL.set(0.4, 0, -0.5); elbPoleR.set(-0.4, 0, -0.5);
      } else if (idx === 1) {
        // T: wide horizontal abduction
        stage = "T — 中背水平外展"; stageCol = "#10b981";
        handL.set(this.lerp(0.20, 0.74, wave), 1.44, this.lerp(0.46, 0.0, wave));
        handR.set(-handL.x, handL.y, handL.z);
        elbPoleL.set(0.4, 0, -0.8); elbPoleR.set(-0.4, 0, -0.8);
      } else if (idx === 2) {
        // W: elbows bent & retracted low, hands out
        stage = "W — 肩胛后缩外旋"; stageCol = "#f59e0b";
        handL.set(this.lerp(0.18, 0.48, wave), this.lerp(1.26, 1.48, wave), this.lerp(0.42, 0.06, wave));
        handR.set(-handL.x, handL.y, handL.z);
        elbPoleL.set(0.5, -0.8, -0.7); elbPoleR.set(-0.5, -0.8, -0.7);
      } else {
        // L: elbows 90° at shoulder height, external rotation up into scarecrow
        stage = "L — 90° 肩袖外旋"; stageCol = "#a855f7";
        handL.set(0.46, this.lerp(1.38, 1.68, wave), this.lerp(0.28, -0.02, wave));
        handR.set(-handL.x, handL.y, handL.z);
        elbPoleL.set(0.9, -0.1, -0.2); elbPoleR.set(-0.9, -0.1, -0.2);
      }
      // Show elastic band stretched between left and right hands!
      P.cableGrp.visible = true; P.cableGrp.userData.cPostL.visible = false; P.cableGrp.userData.cPostR.visible = false;
      P.cableGrp.userData.cLineR.visible = false;
      this.placeLimb(P.cableGrp.userData.cLineL, handL, handR, 1.4);
      P.cableGrp.userData.liveLinks = [{ line: "cLineL", fromKey: "palmL", to: "palmR", sc: 1.4 }];
      metric = "四平面肩袖稳定激活";
    } else if (rig === "facepull") {
      const w = this.tempoWave(p, 0.36, 0.58, 0.90); const pull = 1 - w.val;
      stage = pull > 0.82 ? "EXTERNAL ROTATION 外旋顶峰" : w.stage; stageCol = w.color; pulseAmt = 0.3 + pull * 0.7; camTargetY = 1.15;
      handL.set(this.lerp(0.16, 0.38, pull), this.lerp(1.42, 1.56, pull), this.lerp(0.54, 0.06, pull));
      handR.set(-handL.x, handL.y, handL.z);
      elbPoleL.set(0.8, 0.1, -0.4); elbPoleR.set(-0.8, 0.1, -0.4);
      P.cableGrp.visible = true; P.cableGrp.userData.cPostL.position.set(0, 1.1, 1.12); P.cableGrp.userData.cPostR.visible = false;
      this.placeLimb(P.cableGrp.userData.cLineL, this.v3(0, 1.52, 1.10), handL, 1);
      this.placeLimb(P.cableGrp.userData.cLineR, this.v3(0, 1.52, 1.10), handR, 1);
      P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: this.v3(0, 1.52, 1.10), to: "palmL", sc: 1 }, { line: "cLineR", from: this.v3(0, 1.52, 1.10), to: "palmR", sc: 1 }];
      metric = "手腕拉至比手肘更靠后";
    } else if (rig === "lizard") {
      const w = this.tempoWave(p, 0.42, 0.58, 0.90); const tw = 1 - w.val;
      stage = tw > 0.75 ? "THORACIC OPEN 胸椎打开" : "HIP SINK 沉髋"; stageCol = "#10b981"; pulseAmt = 0.4 + tw * 0.6; camTargetY = 0.55;
      footL.set(0.20, 0.035, 0.44); footR.set(-0.14, 0.04, -0.68);
      kneePoleL.set(0.20, 0.6, 0.8); kneePoleR.set(0.0, -0.8, 0.6);
      pelvis.set(0, 0.42, -0.06); chest.set(0, 0.58, 0.38);
      torsoFwd.set(Math.sin(tw * 1.1), Math.cos(tw * 1.1) * -0.5, 0.3).normalize();
      handR.set(-0.18, 0.04, 0.44); // planted support hand
      const a = this.lerp(-1.3, 1.45, tw);
      handL.set(0.18 + Math.cos(a) * 0.44, 0.58 + Math.sin(a) * 0.54, 0.38);
      metric = `胸椎旋转: ${Math.round(tw * 165)}°`;
    } else if (rig === "copenhagen") {
      const pulse = (Math.sin(p * Math.PI * 4) + 1) * 0.5;
      stage = "ISOMETRIC 内收肌静力撑"; stageCol = "#10b981"; pulseAmt = 0.5 + pulse * 0.5; camTargetY = 0.38;
      P.plyoBox.visible = true; P.plyoBox.position.set(0, 0, -0.66);
      chest.set(0, 0.34, 0.46); pelvis.set(0, 0.34, -0.02); torsoFwd.set(1, 0, 0);
      footL.set(0, 0.35, -0.66); footR.set(0, 0.16, -0.46);
      kneePoleL.set(1.0, 0.1, 0); kneePoleR.set(1.0, 0.1, 0);
      elbROverride = this.v3(0, 0.055, 0.46);
      handR.set(0.28, 0.045, 0.46); // forearm flat on floor!
      handL.set(0, 0.78, 0.46);
      metric = "25s / 侧 · 严禁掉胯";
    } else if (rig === "pallof") {
      const w = this.tempoWave(p, 0.36, 0.60, 0.90); const out = 1 - w.val;
      stage = out > 0.8 ? "ANTI-ROTATION 抗旋停顿 3s" : w.stage; stageCol = w.color; pulseAmt = 0.35 + out * 0.65;
      footL.set(0.22, 0.035, 0); footR.set(-0.22, 0.035, 0);
      if (style === "chop") {
        const yaw = this.lerp(0.62, -0.62, out);
        torsoFwd.set(Math.sin(yaw), 0, Math.cos(yaw)).normalize();
        const rH = 0.36;
        const hY = this.lerp(1.56, 1.12, out);
        handL.set(Math.sin(yaw) * rH + 0.04, hY, Math.cos(yaw) * rH);
        handR.set(Math.sin(yaw) * rH - 0.04, hY - 0.02, Math.cos(yaw) * rH);
      } else {
        handL.set(0.06, 1.24, this.lerp(0.22, 0.48, out)); handR.set(-0.06, 1.24, handL.z);
      }
      P.cableGrp.visible = true; P.cableGrp.userData.cPostL.position.set(1.15, 1.1, 0.35); P.cableGrp.userData.cPostR.visible = false; P.cableGrp.userData.cLineR.visible = false;
      this.placeLimb(P.cableGrp.userData.cLineL, this.v3(1.15, style === "chop" ? 1.95 : 1.24, 0.35), handL, 1);
      P.cableGrp.userData.liveLinks = [{ line: "cLineL", from: this.v3(1.15, style === "chop" ? 1.95 : 1.24, 0.35), to: "palmMid", sc: 1 }];
      metric = style === "chop" ? `胸椎旋转: ${Math.round(Math.abs(out - 0.5) * 140)}°` : "抵抗侧向扭力 · 防开门";
    } else if (rig === "hanging_leg_raise") {
      const w = this.tempoWave(p, 0.38, 0.54, 0.90); const lift = 1 - w.val;
      stage = w.stage; stageCol = w.color; pulseAmt = 0.3 + lift * 0.7; camTargetY = 1.42;
      P.pullupRig.visible = true;
      handL.set(0.28, 2.26, 0); handR.set(-0.28, 2.26, 0);
      elbPoleL.set(0.4, -0.1, 0.5); elbPoleR.set(-0.4, -0.1, 0.5);
      chest.set(0, 1.66, 0); pelvis.set(0, 1.18, lift * 0.07);
      if (style === "knee_raise") {
        // True Hanging Knee Raise: knees tuck high to chest while shins stay folded (ZERO leg spin!)
        footL.set(0.12, this.lerp(0.44, 0.92, lift), this.lerp(0.04, 0.34, lift));
        footR.set(-0.12, footL.y, footL.z);
        kneePoleL.set(0.12, 0.75, 0.95); kneePoleR.set(-0.12, 0.75, 0.95);
        metric = "悬垂卷骨盆提膝 · 零摆荡";
      } else {
        // Straight-leg raise with UP-FORWARD pole vector (fixes 142° horizontal leg-spin singularity!)
        const a = this.lerp(-Math.PI / 2, 0.24, lift);
        footL.set(0.12, pelvis.y + Math.sin(a) * 0.82, pelvis.z + Math.cos(a) * 0.82);
        footR.set(-0.12, footL.y, footL.z);
        kneePoleL.set(0.10, 0.95, 0.30); kneePoleR.set(-0.10, 0.95, 0.30);
        metric = "卷骨盆直腿举 · 零晃动";
      }
    } else if (rig === "crunch") {
      camTargetY = 0.36;
      if (style === "plank") {
        const br = (Math.sin(p * Math.PI * 2) + 1) * 0.5;
        stage = "ISOMETRIC CORE 平板核心锁死"; stageCol = "#10b981"; pulseAmt = 0.5 + br * 0.35;
        pelvis.set(0, 0.30 + br * 0.015, -0.02); chest.set(0, 0.32 + br * 0.015, 0.46);
        torsoFwd.set(0, -1, 0);
        footL.set(0.14, 0.04, -0.82); footR.set(-0.14, 0.04, -0.82);
        kneePoleL.set(0.1, -1, 0.1); kneePoleR.set(-0.1, -1, 0.1);
        elbLOverride = this.v3(0.16, 0.055, 0.44); elbROverride = this.v3(-0.16, 0.055, 0.44);
        handL.set(0.14, 0.045, 0.70); handR.set(-0.14, 0.045, 0.70);
        metric = "骨盆微后倾 · 严禁塌腰";
      } else if (style === "bicycle") {
        const c = p * Math.PI * 2;
        stage = "BICYCLE CRUNCH 空中单车卷腹"; stageCol = "#38bdf8"; pulseAmt = 0.55 + Math.abs(Math.sin(c)) * 0.4;
        pelvis.set(0, 0.14, 0.06); chest.set(Math.sin(c) * 0.06, 0.32, -0.36);
        torsoFwd.set(Math.sin(c) * 0.45, 0.9, 0.25).normalize();
        const cyL = Math.sin(c), cyR = -cyL;
        footL.set(0.14, 0.36 + Math.max(0, cyL) * 0.18, 0.46 - cyL * 0.30);
        footR.set(-0.14, 0.36 + Math.max(0, cyR) * 0.18, 0.46 - cyR * 0.30);
        kneePoleL.set(0.1, 1.0, 0.2); kneePoleR.set(-0.1, 1.0, 0.2);
        handL.set(0.18, chest.y + 0.12, chest.z + 0.04); handR.set(-0.18, chest.y + 0.12, chest.z + 0.04);
        elbPoleL.set(0.9, 0.3, 0.2); elbPoleR.set(-0.9, 0.3, 0.2);
        metric = "对侧肩找膝 · 下背压垫";
      } else if (style === "v_up") {
        const w = this.tempoWave(p, 0.38, 0.54, 0.88); const up = 1 - w.val;
        stage = w.stage; stageCol = w.color; pulseAmt = 0.35 + up * 0.65;
        pelvis.set(0, 0.14, 0.04);
        const tA = this.lerp(0.08, 0.82, up), lA = this.lerp(0.12, 1.15, up);
        chest.set(0, pelvis.y + Math.sin(tA) * 0.46, pelvis.z - Math.cos(tA) * 0.46);
        torsoFwd.set(0, Math.cos(tA), Math.sin(tA)).normalize();
        footL.set(0.12, pelvis.y + Math.sin(lA) * 0.82, pelvis.z + Math.cos(lA) * 0.82);
        footR.set(-0.12, footL.y, footL.z);
        kneePoleL.set(0.1, 0.5, -0.8); kneePoleR.set(-0.1, 0.5, -0.8);
        handL.set(0.16, chest.y + Math.sin(tA + 0.4) * 0.48, chest.z + Math.cos(tA + 0.4) * 0.48);
        handR.set(-0.16, handL.y, handL.z);
        elbPoleL.set(0.6, 0.1, -0.5); elbPoleR.set(-0.6, 0.1, -0.5);
        metric = "仰卧举腿/两头起 · 控速下放";
      } else {
        const w = this.tempoWave(p, 0.38, 0.54, 0.88); const curl = 1 - w.val;
        stage = w.stage; stageCol = w.color; pulseAmt = 0.35 + curl * 0.65;
        pelvis.set(0, 0.14, 0.08);
        const ang = this.lerp(0.08, style === "situp" ? 1.15 : 0.62, curl);
        chest.set(0, pelvis.y + Math.sin(ang) * 0.46, pelvis.z - Math.cos(ang) * 0.46);
        torsoFwd.set(0, Math.cos(ang), Math.sin(ang)).normalize();
        footL.set(0.15, 0.04, 0.62); footR.set(-0.15, 0.04, 0.62);
        kneePoleL.set(0.1, 1.0, 0.2); kneePoleR.set(-0.1, 1.0, 0.2);
        handL.set(0.16, chest.y + 0.14, chest.z + 0.06); handR.set(-0.16, handL.y, handL.z);
        elbPoleL.set(0.9, 0.3, 0.2); elbPoleR.set(-0.9, 0.3, 0.2);
        metric = style === "situp" ? "仰卧起坐 · 核心卷动" : "仰卧卷腹 · 下背贴垫";
      }
    } else if (rig === "stretch") {
      camTargetY = 0.42;
      const w = (Math.sin(p * Math.PI * 2 - Math.PI / 2) + 1) * 0.5;
      pulseAmt = 0.35 + w * 0.55;
      if (style === "hamstring_seated") {
        stage = "SEATED HAMSTRING 坐姿腘绳肌拉伸"; stageCol = "#10b981";
        pelvis.set(0, 0.14, -0.10);
        const lean = this.lerp(0.10, 1.05, w);
        chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
        footL.set(0.14, 0.06, 0.72); footR.set(-0.14, 0.06, 0.72);
        kneePoleL.set(0.1, 1.0, 0.0); kneePoleR.set(-0.1, 1.0, 0.0);
        handL.set(0.14, this.lerp(0.50, 0.18, w), this.lerp(0.28, 0.66, w));
        handR.set(-0.14, handL.y, handL.z);
        elbPoleL.set(0.6, -0.4, -0.4); elbPoleR.set(-0.6, -0.4, -0.4);
        metric = "挺胸折叠髋部 · 匀速呼气";
      } else {
        stage = "LYING HAMSTRING 卧姿直腿腘绳肌拉伸"; stageCol = "#10b981";
        pelvis.set(0, 0.14, 0.06); chest.set(0, 0.16, -0.42); torsoFwd.set(0, 1, 0);
        const a = this.lerp(0.14, 1.38, w); // 8° -> 79° smooth straight-leg hamstring stretch!
        footL.set(0.12, pelvis.y + Math.sin(a) * 0.84, pelvis.z + Math.cos(a) * 0.84);
        footR.set(-0.14, 0.08, 0.88);
        kneePoleL.set(0.08, 0.35, -0.95); kneePoleR.set(-0.08, 1.0, 0.0);
        handL.set(0.18, pelvis.y + 0.16 + w * 0.36, pelvis.z + 0.06 + w * 0.22);
        handR.set(-0.26, 0.10, -0.10);
        elbPoleL.set(0.6, -0.2, -0.5); elbPoleR.set(-0.6, -0.2, -0.5);
        metric = "骨盆压紧垫面 · 腘绳肌柔和拉伸";
      }
    } else if (rig === "shrug") {
      const w = this.tempoWave(p, 0.35, 0.58, 0.90); const up = 1 - w.val;
      stage = up > 0.8 ? "PEAK HOLD 顶峰耸肩停顿" : w.stage; stageCol = w.color;
      pulseAmt = 0.3 + up * 0.7; camTargetY = 1.25;
      pelvis.set(0, 0.94, 0); chest.set(0, 1.42 + up * 0.045, 0);
      handL.set(0.26, 0.88 + up * 0.075, style === "db" ? 0.02 : 0.12);
      handR.set(-0.26, handL.y, handL.z);
      if (style === "db") {
        P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, Math.PI / 2, 0);
        P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, Math.PI / 2, 0);
      } else {
        P.barbell.visible = true; P.barbell.position.set(0, handL.y, handL.z); P.barbell.rotation.set(0, 0, 0);
      }
      metric = "垂直上提肩峰 · 严禁绕肩";
    } else if (rig === "kickback") {
      const w = this.tempoWave(p, 0.36, 0.54, 0.90); const ext = 1 - w.val;
      stage = ext > 0.8 ? "GLUTE PEAK 顶峰夹臀" : w.stage; stageCol = w.color;
      pulseAmt = 0.35 + ext * 0.65; camTargetY = 0.56;
      pelvis.set(0, 0.56, -0.26); chest.set(0, 0.58, 0.22); torsoFwd.set(0, -1, 0);
      footL.set(0.14, 0.04, -0.66);
      footR.set(-0.14, 0.08 + ext * 0.64, -0.64 - ext * 0.34);
      kneePoleL.set(0.05, -1.0, 0.3); kneePoleR.set(-0.05, -1.0, 0.3);
      handL.set(0.18, 0.04, 0.24); handR.set(-0.18, 0.04, 0.24);
      elbPoleL.set(0.3, -0.1, -1.0); elbPoleR.set(-0.3, -0.1, -1.0);
      metric = "核心锁死不塌腰 · 纯伸髋发力";
    } else if (rig === "balance") {
      if (style === "airplane") {
        // Single-Leg Hip Airplane: hinged horizontal T-stance with active pelvic open/close rotation!
        const rot = Math.sin(p * Math.PI * 2) * 0.85; // open +48° / close -48°
        stage = "HIP AIRPLANE 骨盆开合抗旋"; stageCol = "#10b981"; pulseAmt = 0.4 + Math.abs(rot) * 0.6;
        footL.set(0.06, 0.035, 0);
        pelvis.set(0.04, 0.84, 0);
        const a = 1.38;
        chest.set(0.04, pelvis.y + Math.cos(a) * 0.48, pelvis.z + Math.sin(a) * 0.48);
        torsoFwd.set(Math.sin(rot), -Math.cos(rot), 0.15).normalize();
        footR.set(-0.08 + Math.sin(rot) * 0.18, pelvis.y - Math.cos(a) * 0.82, pelvis.z - Math.sin(a) * 0.82);
        kneePoleR.set(-0.08, -0.9, 0.2);
        handL.set(0.04 + Math.cos(rot) * 0.52, chest.y + Math.sin(rot) * 0.44, chest.z);
        handR.set(0.04 - Math.cos(rot) * 0.52, chest.y - Math.sin(rot) * 0.44, chest.z);
        metric = "单腿铰链 · 慢速开合骨盆";
      } else {
        const w = this.tempoWave(p, 0.45, 0.62, 0.92); const tv = w.val;
        stage = tv > 0.7 ? "PROPRIOCEPTION 本体感觉锁" : "HINGE 铰链"; stageCol = "#10b981"; pulseAmt = 0.4 + tv * 0.6;
        footL.set(0.08, 0.035, 0);
        pelvis.set(0.05, 0.84, 0);
        const a = this.lerp(0.05, 1.42, tv);
        chest.set(0.05, pelvis.y + Math.cos(a) * 0.48, pelvis.z + Math.sin(a) * 0.48);
        footR.set(-0.08, pelvis.y - Math.cos(a) * 0.84, pelvis.z - Math.sin(a) * 0.84);
        kneePoleR.set(-0.08, -0.9, 0.2);
        handL.set(0.54 * tv + 0.24 * (1 - tv), chest.y, chest.z); handR.set(-handL.x, chest.y, chest.z);
        metric = "赤脚盲踩稳定";
      }
    } else if (rig === "adductor") {
      // Seated Hip Adductor Machine!
      const w = this.tempoWave(p, 0.40, 0.56, 0.90); const sq = 1 - w.val;
      stage = sq > 0.82 ? "ADDUCTOR SQUEEZE 坐姿内收" : w.stage; stageCol = w.color;
      pulseAmt = 0.3 + sq * 0.7; camTargetY = 0.82;
      P.legMachine.visible = true; P.legMachine.userData.lmRoller.visible = false;
      pelvis.set(0, 0.78, -0.02); chest.set(0, 1.24, -0.08);
      handL.set(0.28, 0.74, 0.06); handR.set(-0.28, 0.74, 0.06);
      const spread = this.lerp(0.48, 0.12, sq);
      footL.set(spread, 0.30, 0.42); footR.set(-spread, 0.30, 0.42);
      kneePoleL.set(spread * 2.2, 0.8, 0.7); kneePoleR.set(-spread * 2.2, 0.8, 0.7);
      metric = "1s 顶峰夹紧 · 护髋防拉伤";
    } else if (rig === "hip_mobility") {
      const w = (Math.sin(p * Math.PI * 2 - Math.PI / 2) + 1) * 0.5;
      pulseAmt = 0.4 + w * 0.5; camTargetY = 0.46;
      pelvis.set(0, 0.14, 0);
      if (style === "90_90") {
        // True 90/90 Windshield-Wiper: BOTH knees drop cleanly to floor (y=0.08) at ends, lift smoothly through center!
        const sw = Math.sin(p * Math.PI * 2); // -1 left 90/90 <-> 0 center knees up <-> +1 right 90/90
        const tS = (sw + 1) * 0.5; // 0..1
        const lift = 1 - Math.abs(sw); // peaks at 1 when passing through center!
        stage = "90/90 WINDSHIELD 髋内外旋"; stageCol = "#10b981";
        chest.set(sw * 0.03, 0.62, 0.04);
        torsoFwd.set(sw * 0.20, 0, 1).normalize();
        // Exact thigh & shin kinematics: heels stay planted on floor while knees sweep side-to-side!
        const hipL0 = this.v3(0.105, 0.10, 0), hipR0 = this.v3(-0.105, 0.10, 0);
        const kL = this.v3(this.lerp(0.42, -0.02, tS), 0.08 + lift * 0.30, this.lerp(0.08, 0.41, tS));
        const kR = this.v3(this.lerp(0.02, -0.42, tS), 0.08 + lift * 0.30, this.lerp(0.41, 0.08, tS));
        kneeLOverride = hipL0.clone().add(kL.sub(hipL0).normalize().multiplyScalar(L_THIGH));
        kneeROverride = hipR0.clone().add(kR.sub(hipR0).normalize().multiplyScalar(L_THIGH));
        const fL_t = this.v3(this.lerp(0.42, -0.42, tS), 0.04, this.lerp(-0.34, 0.42, tS));
        const fR_t = this.v3(this.lerp(0.42, -0.42, tS), 0.04, this.lerp(0.42, -0.34, tS));
        footL.copy(kneeLOverride).add(fL_t.sub(kneeLOverride).normalize().multiplyScalar(L_SHIN)); footL.y = 0.04;
        footR.copy(kneeROverride).add(fR_t.sub(kneeROverride).normalize().multiplyScalar(L_SHIN)); footR.y = 0.04;
        handL.set(0.24, 0.50, 0.18); handR.set(-0.24, 0.50, 0.18);
        metric = "脊柱挺直 · 双膝同步内外旋";
      } else {
        stage = "DEEP MOBILITY 深度开髋"; stageCol = "#10b981";
        const lean = this.lerp(0.1, 1.15, w);
        chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
        footL.set(0.58, 0.04, 0.52); footR.set(-0.58, 0.04, 0.52);
        kneePoleL.set(0.2, 1.0, 0.2); kneePoleR.set(-0.2, 1.0, 0.2);
        handL.set(0.24, chest.y - 0.15, chest.z + 0.35); handR.set(-0.24, handL.y, handL.z);
        metric = "抱石贴壁青蛙髋";
      }
    } else if (rig === "plyo") {
      if (style === "drop_jump") {
        P.plyoBox.visible = true; P.plyoBox.position.set(0, 0, -0.35); P.plyoBox.userData.ring.visible = true;
        let z, fy, cr = 0, imp = 0;
        if (p < 0.20) { const t = p / 0.20; z = this.lerp(-0.35, -0.05, t); fy = 0.33; stage = "STEP OFF 迈出落体"; stageCol = "#38bdf8"; }
        else if (p < 0.40) { const t = (p - 0.20) / 0.20; z = this.lerp(-0.05, 0.22, t); fy = 0.33 * (1 - t * t); stage = "FREEFALL 落体"; stageCol = "#94a3b8"; }
        else if (p < 0.54) { const t = (p - 0.40) / 0.14; z = 0.24; fy = 0; cr = Math.sin(t * Math.PI); imp = 1 - t; stage = "IMPACT 5.2×BW 成骨冲击!"; stageCol = "#f59e0b"; }
        else if (p < 0.84) { const t = (p - 0.54) / 0.30; z = this.lerp(0.24, 0.58, t); fy = Math.sin(t * Math.PI) * 0.46; stage = "REBOUND 快速回弹"; stageCol = "#10b981"; }
        else { z = 0.58; fy = 0; cr = Math.sin(((p - 0.84) / 0.16) * Math.PI) * 0.4; stage = "SOFT LAND 缓冲"; stageCol = "#38bdf8"; }
        pulseAmt = 0.35 + imp * 0.65;
        P.plyoBox.userData.ring.position.set(0, 0.015, 0.58);
        P.plyoBox.userData.ring.scale.setScalar(0.6 + (1 - imp) * 2.2);
        P.plyoBox.userData.ring.material.opacity = imp * 0.85;
        footL.set(0.15, fy + 0.035, z); footR.set(-0.15, fy + 0.035, z);
        pelvis.set(0, fy + 0.90 - cr * 0.26, z - cr * 0.12);
        chest.set(0, pelvis.y + 0.47, pelvis.z + cr * 0.14);
        handL.set(0.28, chest.y - 0.22 + fy * 0.6, chest.z + 0.18); handR.set(-0.28, handL.y, handL.z);
        metric = "GRF 4–6×BW · PAP";
      } else if (style === "box_jump") {
        P.plyoBox.visible = true; P.plyoBox.position.set(0, 0, 0.42); P.plyoBox.userData.ring.visible = false;
        let z, fy, cr = 0;
        if (p < 0.25) { z = -0.35; fy = 0; cr = this.smooth(p / 0.25); stage = "LOAD 蓄力"; stageCol = "#38bdf8"; }
        else if (p < 0.65) { const t = (p - 0.25) / 0.40; z = this.lerp(-0.35, 0.42, t); fy = this.lerp(0, 0.34, t) + Math.sin(t * Math.PI) * 0.36; stage = "JUMP 爆发上箱"; stageCol = "#10b981"; }
        else { z = 0.42; fy = 0.34; cr = 0.25 * (1 - (p - 0.65) / 0.35); stage = "QUIET LAND · 走下箱"; stageCol = "#f59e0b"; }
        footL.set(0.15, fy + 0.035, z); footR.set(-0.15, fy + 0.035, z);
        pelvis.set(0, fy + 0.90 - cr * 0.26, z - cr * 0.1); chest.set(0, pelvis.y + 0.47, pelvis.z + cr * 0.12);
        metric = "静音落箱 · 步走下箱";
      } else {
        const hops = (p * 3) % 1, air = Math.sin(hops * Math.PI);
        const x = style === "multi" ? Math.sin(p * Math.PI * 2) * 0.28 : 0;
        const fy = air * 0.22;
        stage = air > 0.2 ? "SPRING REBOUND" : "CONTACT <180ms"; stageCol = "#10b981"; pulseAmt = 0.5 + air * 0.5;
        footL.set(x + 0.12, fy + 0.035, 0); footR.set(x - 0.12, style === "multi" ? fy + 0.24 : fy + 0.035, 0);
        pelvis.set(x, fy + 0.92, 0); chest.set(x, pelvis.y + 0.48, 0);
        metric = "跟腱弹簧刚性";
      }
    } else if (rig === "hangboard") {
      if (style === "block") {
        // Standing Single-Arm Portable Finger Block Overcoming Isometric Pull!
        const pulse = (Math.sin(p * Math.PI * 4) + 1) * 0.5;
        const vib = Math.sin(p * Math.PI * 36) * 0.004;
        stage = "OVERCOMING ISO 单臂指力块拉"; stageCol = "#f59e0b";
        pulseAmt = 0.55 + pulse * 0.45; camTargetY = 0.88;
        P.fingerBlock.visible = true;
        footL.set(0.18, 0.04, 0.14); footR.set(-0.18, 0.04, 0.14);
        pelvis.set(0, 0.84, -0.12); chest.set(0, 1.28, 0.04);
        handL.set(0.16, 0.72 + vib, 0.16);
        handR.set(-0.28, 0.92, 0.02);
        elbPoleL.set(0.2, 0.0, -0.8); elbPoleR.set(-0.4, -0.2, -0.8);
        P.fingerBlock.userData.fbWood.position.set(0.16, 0.70 + vib, 0.16);
        this.placeLimb(P.fingerBlock.userData.fbStrap, this.v3(0.16, 0.02, 0.16), this.v3(0.16, 0.70 + vib, 0.16), 1.0);
        metric = "双脚踩带 · 3–5s 极限上拉";
      } else {
        P.hangboard.visible = true; camTargetY = 1.42;
        const is40 = style === "density40";
        const isActive = style === "repeaters" ? p < 0.7 : true;
        const pulse = (Math.sin(p * Math.PI * 4) + 1) * 0.5;
        pulseAmt = isActive ? (0.5 + pulse * 0.5) : 0.15;
        stage = is40 ? "40% 双脚踩地胶原重塑" : (isActive ? "20mm 半扣悬垂 ACTIVE" : "SHAKE OUT 3s");
        stageCol = is40 ? "#10b981" : "#f59e0b";
        handL.set(0.22, 2.15, 0.14); handR.set(-0.22, 2.15, 0.14);
        if (is40) {
          P.hangboard.position.y = -0.26;
          P.hangboard.userData.beltPlate.visible = false;
          handL.set(0.22, 1.89, 0.14); handR.set(-0.22, 1.89, 0.14);
          chest.set(0, 1.30, 0.08); pelvis.set(0, 0.82, 0.04);
          footL.set(0.18, 0.035, 0.08); footR.set(-0.18, 0.035, 0.08);
          camTargetY = 1.25;
          metric = "★ 严格双脚踩地 · 40% 拉力";
        } else {
          const dy = isActive ? 0 : -0.14;
          chest.set(0, 1.58 + dy, 0.08); pelvis.set(0, 1.10 + dy, 0.08);
          footL.set(0.12, 0.48 + dy, -0.26); footR.set(-0.12, 0.48 + dy, -0.26);
          P.hangboard.userData.beltPlate.visible = style === "max90";
          P.hangboard.userData.beltPlate.position.set(0, pelvis.y - 0.22, 0.08);
          metric = "20mm 半扣 · 严禁全扣";
        }
        elbPoleL.set(0.25, -0.2, 0.6); elbPoleR.set(-0.25, -0.2, 0.6);
      }
    } else if (rig === "climbing") {
      P.boulderWall.visible = true; camTargetY = 1.25;
      const reach = (Math.sin(p * Math.PI * 2 - Math.PI / 2) + 1) * 0.5;
      stage = reach > 0.7 ? "DEADPOINT 抓大斜面" : "HIP-TO-WALL 贴壁发力"; stageCol = "#a855f7";
      pulseAmt = 0.45 + reach * 0.55;
      footL.set(0.26, 0.72, 0.48); footR.set(-0.24, 0.52, 0.54);
      pelvis.set(this.lerp(-0.06, 0.04, reach), this.lerp(1.02, 1.16, reach), this.lerp(0.08, 0.16, reach));
      chest.set(this.lerp(-0.04, 0.08, reach), pelvis.y + 0.46, pelvis.z - 0.04);
      torsoFwd.set(-0.18 + reach * 0.32, 0.25, 0.94).normalize();
      handR.set(-0.26, 1.62, 0.20); // Locked on purple crimp!
      handL.set(this.lerp(0.22, 0.28, reach), this.lerp(1.56, 2.02, reach), this.lerp(0.22, 0.05, reach)); // Reaching to amber sloper!
      kneePoleL.set(0.9, 0.1, 0.2); kneePoleR.set(-0.8, 0.1, 0.3); // Open frog-hip!
      elbPoleL.set(0.5, -0.4, -0.5); elbPoleR.set(-0.5, -0.4, -0.5);
      metric = "20° 仰角 · 重心贴壁";
    } else if (rig === "carry") {
      const s = Math.sin(p * Math.PI * 4);
      stage = "PACKED SCAPULA 沉肩抗侧屈"; stageCol = "#f59e0b"; pulseAmt = 0.6;
      pelvis.set(0, 0.88, 0); chest.set(0, 1.36, 0);
      footL.set(0.14, 0.035 + Math.max(0, s) * 0.08, s * 0.22);
      footR.set(-0.14, 0.035 + Math.max(0, -s) * 0.08, -s * 0.22);
      handL.set(0.27, 0.84, 0.02); handR.set(-0.27, 0.84, 0.02);
      P.dbL.visible = true; P.dbL.position.copy(handL); P.dbL.rotation.set(0, Math.PI / 2, 0);
      if (style !== "suitcase") { P.dbR.visible = true; P.dbR.position.copy(handR); P.dbR.rotation.set(0, Math.PI / 2, 0); }
      metric = style === "suitcase" ? "单侧抗侧屈" : "双侧 35s 沉肩";
    } else if (rig === "c2_row") {
      P.c2Rower.visible = true; camTargetY = 0.72;
      let drive;
      if (p < 0.38) { drive = this.smooth(p / 0.38); stage = "DRIVE 60%腿→20%髋→20%臂"; stageCol = "#10b981"; }
      else { drive = 1 - this.smooth((p - 0.38) / 0.62); stage = "RECOVERY 慢速滑回"; stageCol = "#38bdf8"; }
      pulseAmt = 0.3 + drive * 0.7;
      P.c2Rower.userData.wheel.rotation.x += 0.25;
      const legP = this.clamp(drive / 0.65, 0, 1);
      const hipP = this.clamp((drive - 0.45) / 0.40, 0, 1);
      const armP = this.clamp((drive - 0.60) / 0.40, 0, 1);
      const seatZ = this.lerp(0.06, -0.38, legP);
      P.c2Rower.userData.c2Seat.position.z = seatZ;
      pelvis.set(0, 0.46, seatZ);
      const lean = this.lerp(0.42, -0.34, hipP);
      chest.set(0, pelvis.y + Math.cos(lean) * 0.48, pelvis.z + Math.sin(lean) * 0.48);
      footL.set(0.11, 0.38, 0.42); footR.set(-0.11, 0.38, 0.42);
      kneePoleL.set(0.1, 1, 0.2); kneePoleR.set(-0.1, 1, 0.2);
      const hZ = this.lerp(chest.z + 0.52, chest.z + 0.12, armP);
      const hY = this.lerp(chest.y - 0.08, chest.y - 0.14, armP);
      handL.set(0.16, hY, hZ); handR.set(-0.16, hY, hZ);
      P.c2Rower.userData.c2Handle.position.set(0, hY, hZ);
      this.placeLimb(P.c2Rower.userData.c2Chain, this.v3(0, 0.60, 0.88), this.v3(0, hY, hZ), 1);
      metric = `C2 ${style} · 轻勾手柄`;
    } else if (rig === "bike") {
      const ang = p * Math.PI * 4;
      pulseAmt = 0.55;
      if (style === "elliptical") {
        // Standing Zone 2 Elliptical (reciprocal arms + smooth oval glide!)
        camTargetY = 1.05;
        stage = "ZONE 2 ELLIPTICAL 零冲击椭圆机"; stageCol = "#10b981";
        pelvis.set(0, 1.00 + Math.sin(ang * 2) * 0.025, 0);
        chest.set(0, pelvis.y + 0.48, 0.04);
        footL.set(0.15, 0.18 + Math.sin(ang) * 0.10, Math.cos(ang) * 0.28);
        footR.set(-0.15, 0.18 + Math.sin(ang + Math.PI) * 0.10, Math.cos(ang + Math.PI) * 0.28);
        handL.set(0.26, 1.34, 0.30 - Math.cos(ang) * 0.20);
        handR.set(-0.26, 1.34, 0.30 + Math.cos(ang) * 0.20);
        metric = "上下肢协同 · 65–72% HRmax";
      } else {
        P.bike.visible = true; camTargetY = 0.92;
        stage = "ZONE 2 85 RPM 稳态"; stageCol = "#10b981";
        pelvis.set(0, 0.92, -0.25); chest.set(0, 1.34, 0.02);
        handL.set(0.20, 1.00, 0.38); handR.set(-0.20, 1.00, 0.38);
        footL.set(0.14, 0.34 + Math.sin(ang) * 0.17, 0.05 + Math.cos(ang) * 0.17);
        footR.set(-0.14, 0.34 + Math.sin(ang + Math.PI) * 0.17, 0.05 + Math.cos(ang + Math.PI) * 0.17);
        kneePoleL.set(0.15, 0.9, 0.5); kneePoleR.set(-0.15, 0.9, 0.5);
        metric = "65–72% HRmax · 鼻呼吸";
      }
    } else if (rig === "run") {
      const c = p * Math.PI * 4; const bounce = Math.abs(Math.sin(c)) * 0.06;
      stage = "ZONE 2 178 SPM 轻松跑"; stageCol = "#10b981"; pulseAmt = 0.5;
      pelvis.set(0, 0.92 + bounce, 0); chest.set(0, 1.40 + bounce, 0.06);
      footL.set(0.12, 0.035 + Math.max(0, Math.cos(c)) * 0.22, Math.sin(c) * 0.38);
      footR.set(-0.12, 0.035 + Math.max(0, Math.cos(c + Math.PI)) * 0.22, Math.sin(c + Math.PI) * 0.38);
      handL.set(0.24, 1.08 + bounce, -Math.sin(c) * 0.26);
      handR.set(-0.24, 1.08 + bounce, Math.sin(c) * 0.26);
      metric = "高步频轻落地 · 鼻呼吸";
    } else {
      if (style === "pilates") {
        // Reformer Pilates Carriage: Supine Tabletop -> 45° Controlled Leg Extension + Core Stability!
        const w = this.tempoWave(p, 0.42, 0.58, 0.90); const ext = 1 - w.val;
        P.bench.visible = true; P.bench.position.set(0, 0, -0.06); camTargetY = 0.68;
        stage = "PILATES HUNDRED 核心床分节控制"; stageCol = "#10b981"; pulseAmt = 0.35 + ext * 0.65;
        pelvis.set(0, 0.54, 0.14); chest.set(0, 0.56 + ext * 0.06, -0.34); torsoFwd.set(0, 1, 0.1).normalize();
        footL.set(0.12, this.lerp(0.88, 1.02, ext), this.lerp(0.46, 0.82, ext));
        footR.set(-0.12, footL.y, footL.z);
        kneePoleL.set(0.1, 1, -0.2); kneePoleR.set(-0.1, 1, -0.2);
        handL.set(0.24, 0.68 + Math.sin(p * Math.PI * 8) * 0.03, 0.14);
        handR.set(-0.24, handL.y, 0.14);
        metric = "骨盆中立 · 肋间呼吸配合";
      } else {
        // Recovery / NSDR / Sauna / Cryo / Compex
        P.recoveryAura.visible = true; P.recoveryAura.position.set(0, 0, 0); camTargetY = 0.36;
        const br = (Math.sin(p * Math.PI * 2) + 1) * 0.5;
        stage = "PARASYMPATHETIC 副交感修复"; stageCol = style === "sauna" ? "#f59e0b" : (style === "cryo" ? "#38bdf8" : "#10b981");
        pulseAmt = 0.25 + br * 0.35;
        P.recoveryAura.children.forEach((r) => {
          r.scale.setScalar(0.95 + br * 0.15);
          r.material.color.set(stageCol);
        });
        chest.set(0, 0.16 + br * 0.02, -0.35); pelvis.set(0, 0.14, 0.12); torsoFwd.set(0, 1, 0);
        footL.set(0.16, 0.08, 0.88); footR.set(-0.16, 0.08, 0.88);
        kneePoleL.set(0.1, 1.0, 0.0); kneePoleR.set(-0.1, 1.0, 0.0);
        handL.set(0.36, 0.10, -0.05); handR.set(-0.36, 0.10, -0.05);
        metric = "拉高次日 HRV";
      }
    }

    // ---------- Assemble Full 3D Skeleton & Sculpted Limbs ----------
    const torsoUp = chest.clone().sub(pelvis).normalize();
    const torsoRight = new THREE.Vector3().crossVectors(torsoUp, torsoFwd);
    if (torsoRight.lengthSq() < 1e-4) torsoRight.set(1, 0, 0); else torsoRight.normalize();
    const orthoFwd = new THREE.Vector3().crossVectors(torsoRight, torsoUp).normalize();
    const torsoMat4 = new THREE.Matrix4().makeBasis(torsoRight, torsoUp, orthoFwd);
    const torsoQuat = new THREE.Quaternion().setFromRotationMatrix(torsoMat4);

    M.pelvisGrp.position.copy(pelvis);
    M.pelvisGrp.quaternion.copy(torsoQuat);
    // Core (6-pack abs / obliques / lumbar spine) rotates in 100% lockstep with torsoQuat!
    M.coreMesh.position.copy(pelvis);
    M.coreMesh.quaternion.copy(torsoQuat);
    M.coreMesh.scale.set(1, Math.max(0.18, chest.distanceTo(pelvis)), 1);
    M.chestGrp.position.copy(chest);
    M.chestGrp.quaternion.copy(torsoQuat);

    // Neck & Head aligned atop chest
    const neckPos = chest.clone().addScaledVector(torsoUp, 0.10);
    M.headGrp.position.copy(neckPos);
    M.headGrp.quaternion.copy(torsoQuat);

    // Shoulder & Hip sockets in world space
    const shL = chest.clone().addScaledVector(torsoRight, 0.20).addScaledVector(torsoUp, 0.04);
    const shR = chest.clone().addScaledVector(torsoRight, -0.20).addScaledVector(torsoUp, 0.04);
    const hipL = pelvis.clone().addScaledVector(torsoRight, 0.105).addScaledVector(torsoUp, -0.04);
    const hipR = pelvis.clone().addScaledVector(torsoRight, -0.105).addScaledVector(torsoUp, -0.04);

    // 3D Two-Bone IK for both Legs and both Arms (with exact-contact overrides where needed!)
    const kneeL = kneeLOverride ? kneeLOverride.clone() : this.solveIK3D(hipL, footL, L_THIGH, L_SHIN, kneePoleL);
    const kneeR = kneeROverride ? kneeROverride.clone() : this.solveIK3D(hipR, footR, L_THIGH, L_SHIN, kneePoleR);
    const elbL = elbLOverride ? elbLOverride.clone() : this.solveIK3D(shL, handL, L_UARM, L_FARM, elbPoleL);
    const elbR = elbROverride ? elbROverride.clone() : this.solveIK3D(shR, handR, L_UARM, L_FARM, elbPoleR);

    // Compute True Anatomical Anterior (+Z) Vectors for Every Limb (ZERO 180° Flips!)
    const hingeAnterior = (A, mid, B, fallback) => {
      const ab = B.clone().sub(A);
      const abLenSq = ab.lengthSq();
      if (abLenSq < 1e-5) return fallback.clone();
      const tProj = this.clamp(mid.clone().sub(A).dot(ab) / abLenSq, 0, 1);
      const bend = mid.clone().sub(A.clone().addScaledVector(ab, tProj));
      const mag = bend.length();
      if (mag > 0.055) return bend.multiplyScalar(1 / mag);
      if (mag > 0.015) return bend.multiplyScalar(1 / mag).lerp(fallback, 1 - (mag - 0.015) / 0.04).normalize();
      return fallback.clone();
    };
    const kneeFwdL = hingeAnterior(hipL, kneeL, footL, orthoFwd);
    const kneeFwdR = hingeAnterior(hipR, kneeR, footR, orthoFwd);
    // For arms, inside of elbow bend (biceps) is OPPOSITE to the outward elbow point!
    const armFwdL = hingeAnterior(shL, elbL, handL, orthoFwd.clone().negate()).negate();
    const armFwdR = hingeAnterior(shR, elbR, handR, orthoFwd.clone().negate()).negate();

    this.placeOrientedLimb(M.thighL, hipL, kneeL, kneeFwdL, 1.0);
    this.placeOrientedLimb(M.thighR, hipR, kneeR, kneeFwdR, 1.0);
    this.placeOrientedLimb(M.shinL, kneeL, footL, kneeFwdL, 1.0);
    this.placeOrientedLimb(M.shinR, kneeR, footR, kneeFwdR, 1.0);
    this.placeOrientedLimb(M.uArmL, shL, elbL, armFwdL, 1.0);
    this.placeOrientedLimb(M.uArmR, shR, elbR, armFwdR, 1.0);
    this.placeOrientedLimb(M.fArmL, elbL, handL, armFwdL, 1.0);
    this.placeOrientedLimb(M.fArmR, elbR, handR, armFwdR, 1.0);

    M.joints.kneeL.position.copy(kneeL); M.joints.kneeR.position.copy(kneeR);
    M.joints.elbL.position.copy(elbL);   M.joints.elbR.position.copy(elbR);

    // Orient sculpted hands seamlessly along forearm axes (with zero-length guard)!
    const handDirL = handL.clone().sub(elbL);
    if (handDirL.lengthSq() < 1e-4) handDirL.set(0, -1, 0); else handDirL.normalize();
    const handDirR = handR.clone().sub(elbR);
    if (handDirR.lengthSq() < 1e-4) handDirR.set(0, -1, 0); else handDirR.normalize();
    this.placeOrientedLimb(M.joints.handL, handL, handL.clone().add(handDirL), armFwdL, 1.0);
    M.joints.handL.scale.set(1, 1, 1);
    this.placeOrientedLimb(M.joints.handR, handR, handR.clone().add(handDirR), armFwdR, 1.0);
    M.joints.handR.scale.set(1, 1, 1);

    // Orient sculpted athletic shoes cleanly along shin-anterior direction (zero-vector safe)!
    const orientFoot = (mesh, footPt, kneePt, kFwd) => {
      mesh.position.set(footPt.x, Math.max(0.032, footPt.y), footPt.z);
      const onFloor = footPt.y < 0.16;
      const shinVec = footPt.clone().sub(kneePt);
      if (shinVec.lengthSq() < 1e-4) shinVec.set(0, -1, 0); else shinVec.normalize();
      const fDir = kFwd.clone();
      if (onFloor) fDir.y = 0;
      else fDir.addScaledVector(shinVec, -fDir.dot(shinVec));
      if (fDir.lengthSq() < 1e-4) fDir.set(0, 0, 1);
      fDir.normalize();
      const upV = onFloor ? this.v3(0, 1, 0) : shinVec.clone().negate();
      const rV = new THREE.Vector3().crossVectors(upV, fDir);
      if (rV.lengthSq() < 1e-4) rV.set(1, 0, 0); else rV.normalize();
      const uOrtho = new THREE.Vector3().crossVectors(fDir, rV).normalize();
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(rV, uOrtho, fDir));
    };
    orientFoot(M.joints.footL, footL, kneeL, kneeFwdL);
    orientFoot(M.joints.footR, footR, kneeR, kneeFwdR);

    // Drive Z-Anatomy Medical Atlas GLB when loaded & active!
    const useAtlasGLB = (this._glbAtlas.status === "ready" && this.bodyTheme === "atlas" && this._glbAtlas.mode === "skinned");
    if (this._glbAtlas.status === "ready" && this.bodyTheme === "atlas") {
      this.applyPoseToAtlasGLB({
        rig, style, pelvis, chest, torsoUp, orthoFwd, torsoQuat,
        shL, shR, hipL, hipR, kneeL, kneeR, elbL, elbR, handL, handR, footL, footR,
        kneeFwdL, kneeFwdR, armFwdL, armFwdR
      });
    }

    // ---------- Post-Pose Universal Socket Attachment Engine (v6.7) ----------
    // Locks Dumbbells, Medball, Barbells, All 11 Cable Rigs, Machine Rollers, C2 Handle,
    // Finger Block & Weighted Belt Plates to the EXACT rendered skeleton sockets!
    let palmL = handL.clone(), palmR = handR.clone();
    let liveElbL = elbL.clone(), liveElbR = elbR.clone();
    let liveFootL = footL.clone(), liveFootR = footR.clone();
    let liveHips = pelvis.clone();
    if (useAtlasGLB && this._glbAtlas.bones.handL && this._glbAtlas.bones.handR) {
      const A = this._glbAtlas;
      const wL = new THREE.Vector3(), wR = new THREE.Vector3();
      A.bones.handL.getWorldPosition(wL);
      A.bones.handR.getWorldPosition(wR);
      if (A.bones.foreArmL) A.bones.foreArmL.getWorldPosition(liveElbL);
      if (A.bones.foreArmR) A.bones.foreArmR.getWorldPosition(liveElbR);
      if (A.bones.footL) A.bones.footL.getWorldPosition(liveFootL);
      if (A.bones.footR) A.bones.footR.getWorldPosition(liveFootR);
      if (A.bones.hips) A.bones.hips.getWorldPosition(liveHips);
      const dL = wL.clone().sub(liveElbL); if (dL.lengthSq() > 1e-5) dL.normalize(); else dL.copy(handDirL);
      const dR = wR.clone().sub(liveElbR); if (dR.lengthSq() > 1e-5) dR.normalize(); else dR.copy(handDirR);
      // Offset 5.2cm distally from wrist bone directly into metacarpal grip center!
      palmL.copy(wL).addScaledVector(dL, 0.052);
      palmR.copy(wR).addScaledVector(dR, 0.052);
    } else {
      const fVecL = handL.clone().sub(elbL);
      const fLenL = fVecL.length();
      if (fLenL > L_FARM + 0.005) palmL.copy(elbL).addScaledVector(fVecL, L_FARM / fLenL);
      const fVecR = handR.clone().sub(elbR);
      const fLenR = fVecR.length();
      if (fLenR > L_FARM + 0.005) palmR.copy(elbR).addScaledVector(fVecR, L_FARM / fLenR);
    }

    const palmMid = palmL.clone().add(palmR).multiplyScalar(0.5);
    const footMid = liveFootL.clone().add(liveFootR).multiplyScalar(0.5);

    // 1. Snap Visible Dumbbells cleanly inside live palms (+ lighter visual scale for rehab/isolation!)
    if (P.dbL.visible || P.dbR.visible) {
      const isLightRehabDB = (rig === "ext_rotation" || rig === "wrist" || rig === "lateral_raise" || rig === "prone_incline");
      if (isLightRehabDB) { P.dbL.scale.setScalar(0.80); P.dbR.scale.setScalar(0.80); }
      if (rig === "squat" && style === "goblet") {
        P.dbL.position.copy(palmMid).add(this.v3(0, -0.045, 0.015));
      } else if (rig === "kb_swing") {
        const swDir = palmMid.clone().sub(chest).normalize();
        P.dbL.position.copy(palmMid).addScaledVector(swDir, 0.045);
      } else if (rig === "pullover") {
        P.dbL.position.copy(palmMid);
      } else if (rig === "wrist") {
        const offL = P.dbL.position.clone().sub(handL);
        const offR = P.dbR.position.clone().sub(handR);
        P.dbL.position.copy(palmL).addScaledVector(offL, 0.45);
        P.dbR.position.copy(palmR).addScaledVector(offR, 0.45);
      } else {
        if (P.dbL.visible) P.dbL.position.copy(palmL);
        if (P.dbR.visible) P.dbR.position.copy(palmR);
      }
    }

    // 2. Snap Medicine Ball cleanly in front of / between live palms (ZERO finger-into-sphere overlap!)
    if (P.medball.visible && rig === "medball") {
      if (P.medball.userData.slamMode) {
        if (P.medball.userData.heldPhase) {
          P.medball.position.set(0, palmMid.y + 0.045, palmMid.z + 0.055);
        }
      } else {
        // Chest Pass: ball sits +8.5cm ahead of palmMid so fingers cup outer sides cleanly without sinking in!
        const minBallZ = palmMid.z + 0.088;
        const targetZ = P.medball.userData.heldPhase ? minBallZ : Math.max(minBallZ, Math.min(1.095, P.medball.userData.flightZ || minBallZ));
        P.medball.position.set(0, palmMid.y, targetZ);
      }
    }

    // 3. Snap Barbell cleanly across live palms (or feet for leg_press, shoulders for back squat!)
    if (P.barbell.visible && rig !== "hip_thrust" && !(rig === "calf" && style === "seated")) {
      if (rig === "leg_press") {
        P.barbell.position.set(0, footMid.y + 0.06, footMid.z + 0.14);
      } else if (rig === "squat" && style !== "front" && style !== "zercher") {
        if (useAtlasGLB && this._glbAtlas.bones.armL && this._glbAtlas.bones.armR) {
          const sLw = new THREE.Vector3(), sRw = new THREE.Vector3();
          this._glbAtlas.bones.armL.getWorldPosition(sLw);
          this._glbAtlas.bones.armR.getWorldPosition(sRw);
          const sMid = sLw.add(sRw).multiplyScalar(0.5);
          P.barbell.position.copy(sMid).addScaledVector(torsoUp, 0.03).addScaledVector(orthoFwd, -0.07);
        }
      } else if (rig === "seated_gm") {
        if (useAtlasGLB && this._glbAtlas.bones.armL && this._glbAtlas.bones.armR) {
          const sLw = new THREE.Vector3(), sRw = new THREE.Vector3();
          this._glbAtlas.bones.armL.getWorldPosition(sLw);
          this._glbAtlas.bones.armR.getWorldPosition(sRw);
          const sMid = sLw.add(sRw).multiplyScalar(0.5);
          P.barbell.position.copy(sMid).addScaledVector(torsoUp, 0.04).addScaledVector(orthoFwd, -0.06);
        }
      } else {
        P.barbell.position.copy(palmMid);
      }
    }

    // 4. Snap ALL 11 Cable Rigs & YTWL Band cleanly to live palms / ankles!
    if (P.cableGrp.visible && Array.isArray(P.cableGrp.userData.liveLinks)) {
      const sockMap = { palmL, palmR, palmMid, footL: liveFootL, footR: liveFootR };
      P.cableGrp.userData.liveLinks.forEach(lk => {
        const mesh = P.cableGrp.userData[lk.line];
        const a = lk.fromKey ? sockMap[lk.fromKey] : lk.from;
        const b = sockMap[lk.to];
        if (mesh && a && b) this.placeLimb(mesh, a, b, lk.sc || 1.0);
      });
    }

    // 5. Snap Leg Machine Shin Roller, C2 Rower Handle, Finger Block, Sled Rope & Belt Plates!
    if (P.legMachine.visible && P.legMachine.userData.lmRoller.visible) {
      if (rig === "patellar_iso") {
        P.legMachine.userData.lmRoller.position.set(0, footMid.y + 0.04, footMid.z + 0.075);
      } else if (rig === "leg_curl" && style === "seated") {
        P.legMachine.userData.lmRoller.position.set(0, footMid.y - 0.03, footMid.z - 0.065);
      }
    }
    if (P.c2Rower.visible) {
      const c2 = P.c2Rower.userData;
      c2.c2Handle.position.copy(palmMid);
      this.placeLimb(c2.c2Chain, this.v3(0, 0.54, 0.86), palmMid, 1.0);
    }
    if (P.fingerBlock.visible && rig === "hangboard" && style === "block") {
      const fb = P.fingerBlock.userData;
      fb.fbWood.position.copy(palmL).add(this.v3(0, -0.02, 0));
      this.placeLimb(fb.fbStrap, this.v3(palmL.x, 0.02, palmL.z), fb.fbWood.position, 1.0);
    }
    if (P.slantBoard.visible && P.slantBoard.userData.sledRope.visible && rig === "atg_sled") {
      this.placeLimb(P.slantBoard.userData.sledRope, liveHips, this.v3(0, 0.08, 0.78), 1.0);
    }
    if (P.pullupRig.visible && P.pullupRig.userData.beltPlate.visible) {
      P.pullupRig.userData.beltPlate.position.set(liveHips.x, liveHips.y - 0.22, liveHips.z);
    }
    if (P.hangboard.visible && P.hangboard.userData.beltPlate.visible) {
      P.hangboard.userData.beltPlate.position.set(liveHips.x, liveHips.y - 0.22, liveHips.z);
    }

    // Universal Auto-Kinematics + Smart Focus Framing for ALL remaining rigs!
    const downPhase = stage.includes("ECCENTRIC") || stage.includes("LOWER") || stage.includes("HINGE") || stage.includes("RECOVERY") || stage.includes("LOAD");
    if (!kinSpec) {
      if (rig === "prone_incline") {
        const isTrap = style === "trap3";
        const inc = isTrap ? 0.74 : 0.52;
        const arcPts = [];
        for (let i = 0; i <= 16; i++) {
          const a = isTrap ? this.lerp(-1.45, inc + 0.16, i / 16) : this.lerp(-1.42, 0.06, i / 16);
          if (isTrap) arcPts.push(this.v3(this.lerp(0.22, 0.38, i / 16), chest.y + Math.sin(a) * 0.54, chest.z + Math.cos(a) * 0.54));
          else arcPts.push(this.v3(0.20 + Math.cos(a) * 0.52, chest.y + Math.sin(a) * 0.52, chest.z - 0.02));
        }
        focusCam = { tx: isTrap ? 0.14 : 0, ty: chest.y + 0.04, tz: chest.z + 0.12, az: isTrap ? 0.85 : 0.45, pol: 1.18, r: 1.95 };
        kinSpec = {
          joint: isTrap ? "肩关节 + 下斜方 (45° Y字上举)" : "肩关节水平外展 (后束宽弧)",
          jointEn: isTrap ? "Shoulder + Lower Trap (45° Y-Raise)" : "Shoulder Horizontal Abduction (Rear Delts)",
          anchor: "胸口紧贴斜凳 · 不借腰", anchorEn: "Chest Glued to Bench · Zero Momentum",
          moveJoints: isTrap ? [shL] : [shL, shR], lockJoints: [chest],
          axis: [shR, shL], arcPts,
          arrowPos: handL.clone().add(this.v3(0, 0.04, 0)),
          arrowDir: this.v3(isTrap ? 0.2 : (downPhase ? -0.4 : 0.4), downPhase ? -1 : 1, 0),
          arrowColor: stageCol
        };
      } else if (rig === "facepull") {
        focusCam = { tx: 0, ty: 1.44, tz: 0.16, az: 0.65, pol: 1.24, r: 1.85 };
        kinSpec = {
          joint: "肩关节水平外展 + 外旋 (双臂后拉)", jointEn: "Shoulder Horiz. Abduction + Ext. Rotation",
          anchor: "腕比肘更靠后 · 不耸肩", anchorEn: "Wrists Behind Elbows · Traps Relaxed",
          moveJoints: [shL, shR], lockJoints: [],
          axis: [shL, elbL], axialSpin: true, spinSign: downPhase ? 1 : -1,
          arcPts: [this.v3(0.16, 1.42, 0.54), this.v3(0.28, 1.50, 0.30), this.v3(0.38, 1.56, 0.06)],
          arrowPos: handL, arrowDir: this.v3(downPhase ? -0.4 : 0.4, downPhase ? -0.2 : 0.2, downPhase ? 1 : -1), arrowColor: stageCol
        };
      } else if (rig === "ytwl") {
        focusCam = { tx: 0, ty: 1.42, tz: 0.08, az: 0.32, pol: 1.25, r: 2.05 };
        kinSpec = {
          joint: "肩胛骨四平面稳定 (Y-T-W-L)", jointEn: "Scapular & Rotator Cuff 4-Plane Circuit",
          anchor: "沉肩远离耳朵 · 核心稳定", anchorEn: "Depressed Scapulae · Ribcage Still",
          moveJoints: [shL, shR], lockJoints: [chest],
          arrowPos: handL, arrowDir: this.v3(0.4, 0.6, -0.4), arrowColor: stageCol
        };
      } else if (rig === "patellar_iso") {
        focusCam = { tx: 0.06, ty: 0.66, tz: 0.28, az: 1.28, pol: 1.28, r: 1.65 };
        kinSpec = {
          joint: "膝关节静力抗阻 (精确 65° 屈膝)", jointEn: "Knee Isometric Hold (Exact 65° Flexion)",
          anchor: "角度锁死 45s · 零滑动", anchorEn: "Locked at 65° for 45s · Zero Motion",
          moveJoints: [], lockJoints: [kneeL, kneeR],
          axis: [kneeR, kneeL],
          arrowPos: footL.clone().add(this.v3(0, 0.04, 0.04)), arrowDir: this.v3(0, 0.5, 0.9), arrowColor: "#10b981"
        };
      } else if (rig === "atg_split") {
        if (style === "ankle") {
          focusCam = { tx: 0.14, ty: 0.32, tz: 0.34, az: 1.15, pol: 1.30, r: 1.48 };
          kinSpec = {
            joint: "踝关节背屈 (小腿前倾推膝过脚尖)", jointEn: "Ankle Dorsiflexion (Knee Drive Past Toes)",
            anchor: "前脚跟死贴地面不离地", anchorEn: "Front Heel Glued Flat to Floor",
            moveJoints: [footL, kneeL], lockJoints: [footL],
            axis: [this.v3(footL.x - 0.12, footL.y, footL.z), this.v3(footL.x + 0.12, footL.y, footL.z)],
            arcPts: [this.v3(0.15, 0.45, 0.22), this.v3(0.15, 0.45, 0.35), this.v3(0.15, 0.44, 0.48)],
            arrowPos: kneeL.clone().add(this.v3(0, 0.03, 0.04)), arrowDir: this.v3(0, 0, downPhase ? 1 : -1), arrowColor: stageCol
          };
        } else if (style === "couch") {
          focusCam = { tx: -0.05, ty: 0.50, tz: -0.18, az: 1.18, pol: 1.28, r: 1.85 };
          kinSpec = {
            joint: "后侧髋屈肌/股直肌 (骨盆后倾延展)", jointEn: "Rear Hip Flexor / Rectus Femoris Stretch",
            anchor: "后膝落地 · 后脚贴箱", anchorEn: "Rear Knee Grounded · Posterior Pelvic Tilt",
            moveJoints: [hipR], lockJoints: [kneeR],
            arrowPos: pelvis, arrowDir: this.v3(0, 0, 1), arrowColor: "#10b981"
          };
        } else {
          focusCam = { tx: 0.08, ty: 0.62, tz: 0.18, az: 1.12, pol: 1.26, r: 2.15 };
          kinSpec = {
            joint: "前膝全幅度屈伸 (膝过脚尖)", jointEn: "Front Knee Full Flexion (Knees Over Toes)",
            anchor: "前脚掌贴稳 · 躯干直立", anchorEn: "Front Foot Planted · Upright Torso",
            moveJoints: [kneeL, hipL], lockJoints: [footL],
            arrowPos: kneeL, arrowDir: this.v3(0, -0.3, downPhase ? 1 : -1), arrowColor: stageCol
          };
        }
      } else if (rig === "curl" || rig === "triceps") {
        focusCam = { tx: 0.14, ty: elbL.y + 0.08, tz: elbL.z + 0.10, az: 0.92, pol: 1.24, r: 1.68 };
        kinSpec = {
          joint: rig === "curl" ? "肘关节铰链屈曲 (二头/肱桡)" : "肘关节铰链伸展 (肱三头)",
          jointEn: rig === "curl" ? "Elbow Hinge Flexion (Biceps)" : "Elbow Hinge Extension (Triceps)",
          anchor: "大臂位置锁死不前后晃动", anchorEn: "Upper Arms Pinned Still",
          moveJoints: [elbL], lockJoints: [shL],
          axis: [this.v3(elbL.x - 0.12, elbL.y, elbL.z), this.v3(elbL.x + 0.12, elbL.y, elbL.z)],
          arrowPos: handL, arrowDir: this.v3(0, (rig === "curl" ? !downPhase : downPhase) ? 1 : -1, 0.2), arrowColor: stageCol
        };
      } else if (rig === "lateral_raise") {
        focusCam = { tx: 0, ty: 1.32, tz: 0.04, az: 0.36, pol: 1.24, r: 2.15 };
        const maxA = style === "lu" ? Math.PI * 0.94 : Math.PI * 0.48;
        const arcPts = [];
        for (let i = 0; i <= 16; i++) {
          const a = this.lerp(0.12, maxA, i / 16);
          arcPts.push(this.v3(0.20 + Math.sin(a) * 0.54, 1.44 - Math.cos(a) * 0.54, 0.14 * Math.sin(a)));
        }
        kinSpec = {
          joint: style === "lu" ? "肩关节外展 + 过头外旋 (全幅度)" : "肩关节肩胛平面外展 (中束)",
          jointEn: style === "lu" ? "Shoulder Abduction + Overhead Rotation" : "Scapular-Plane Abduction (Side Delts)",
          anchor: "微前倾 10° · 肘略高于腕", anchorEn: "10° Lean · Elbows Lead Wrists",
          moveJoints: style === "cable" ? [shL] : [shL, shR], lockJoints: [],
          arcPts, arrowPos: handL, arrowDir: this.v3(downPhase ? -0.4 : 0.4, downPhase ? -1 : 1, 0), arrowColor: stageCol
        };
      } else if (rig === "squat" || rig === "leg_press") {
        kinSpec = {
          joint: "髋 + 膝 + 踝 协同屈伸", jointEn: "Hip + Knee + Ankle Triple Flexion/Ext",
          anchor: "足底三点抓地 · 脊柱中立", anchorEn: "Tripod Foot · Braced Neutral Spine",
          moveJoints: [kneeL, hipL], lockJoints: [footL],
          arrowPos: pelvis, arrowDir: this.v3(0, downPhase ? -1 : 1, 0), arrowColor: stageCol
        };
      } else if (rig === "deadlift" || rig === "rdl" || rig === "kb_swing" || rig === "seated_gm" || rig === "hip_thrust") {
        kinSpec = {
          joint: "髋关节铰链伸髋 (臀/腘主导)", jointEn: "Hip Hinge Extension (Glutes / Hams)",
          anchor: "脊柱刚性锁定不弯腰", anchorEn: "Neutral Braced Lumbar Spine",
          moveJoints: [hipL, hipR], lockJoints: [chest],
          axis: [hipR, hipL],
          arrowPos: pelvis, arrowDir: this.v3(0, rig === "hip_thrust" ? (downPhase ? -1 : 1) : 0.2, downPhase ? -1 : 1), arrowColor: stageCol
        };
      } else if (rig === "bench" || rig === "dips" || rig === "pushup" || rig === "cable_fly") {
        kinSpec = {
          joint: rig === "cable_fly" ? "肩关节水平内收 (胸肌挤压)" : "肩水平内收 + 肘伸展",
          jointEn: rig === "cable_fly" ? "Shoulder Horiz. Adduction (Pecs)" : "Shoulder Horiz. Press + Elbow Ext",
          anchor: "肩胛后缩下沉贴紧", anchorEn: "Scapulae Retracted & Depressed",
          moveJoints: [shL, elbL], lockJoints: [chest],
          arrowPos: handL, arrowDir: this.v3(rig === "cable_fly" ? (downPhase ? 1 : -1) : 0, downPhase ? -1 : 1, 0), arrowColor: stageCol
        };
      } else if (rig === "ohp") {
        kinSpec = {
          joint: "肩关节屈曲 + 肩胛上回旋", jointEn: "Shoulder Flexion + Scapular Upward Rot",
          anchor: "夹臀收腹防腰椎反弓", anchorEn: "Glutes & Core Braced · No Over-Arch",
          moveJoints: [shL, shR], lockJoints: [pelvis],
          arrowPos: handL, arrowDir: this.v3(0, downPhase ? -1 : 1, 0), arrowColor: stageCol
        };
      } else if (rig === "pullup" || rig === "pulldown" || rig === "row" || rig === "pullover") {
        kinSpec = {
          joint: rig === "pullover" ? "肩关节伸展 (孤立背阔)" : "肩胛下沉内收 + 肘向髋拉",
          jointEn: rig === "pullover" ? "Shoulder Extension (Isolated Lats)" : "Scapular Depression + Elbow-to-Hip Pull",
          anchor: "先沉肩胛再屈肘", anchorEn: "Lead With Scapulae Before Elbows",
          moveJoints: [shL, elbL], lockJoints: [],
          arrowPos: elbL, arrowDir: this.v3(0, rig === "row" ? 0.3 : (downPhase ? 1 : -1), rig === "row" ? (downPhase ? 1 : -1) : 0), arrowColor: stageCol
        };
      } else if (rig === "lizard") {
        focusCam = { tx: 0.04, ty: 0.54, tz: 0.28, az: 0.85, pol: 1.18, r: 2.05 };
        kinSpec = {
          joint: "胸椎轴向旋转打开 (防腰代偿)", jointEn: "Thoracic Spine Axial Rotation",
          anchor: "支撑手稳按地面 · 后膝绷直", anchorEn: "Support Hand Planted · Rear Knee Locked",
          moveJoints: [chest], lockJoints: [handR, pelvis],
          axis: [pelvis, chest], axialSpin: true, spinSign: 1,
          arrowPos: handL, arrowDir: this.v3(0.4, 0.9, 0), arrowColor: stageCol
        };
      } else if (rig === "balance" && style === "airplane") {
        focusCam = { tx: 0.04, ty: 0.88, tz: 0.04, az: 0.35, pol: 1.24, r: 2.10 };
        kinSpec = {
          joint: "支撑侧髋关节内外旋 (骨盆开合)", jointEn: "Stance Hip Int/Ext Rotation (Pelvis Open/Close)",
          anchor: "支撑脚稳抓地 · 膝微屈", anchorEn: "Stance Foot Tripod · Soft Knee",
          moveJoints: [hipL], lockJoints: [footL],
          axis: [pelvis, chest], axialSpin: true, spinSign: 1,
          arrowPos: handL, arrowDir: this.v3(0, Math.cos(p * Math.PI * 2) >= 0 ? 1 : -1, 0), arrowColor: stageCol
        };
      } else if (rig === "calf" || rig === "tibialis") {
        focusCam = { tx: 0.05, ty: 0.32, tz: 0.16, az: 1.12, pol: 1.32, r: 1.72 };
        kinSpec = {
          joint: rig === "tibialis" ? "踝关节主动背屈 (勾脚尖)" : "踝关节跖屈 / 4.5s 慢离心",
          jointEn: rig === "tibialis" ? "Ankle Dorsiflexion (Tibialis)" : "Ankle Plantarflexion / 4.5s Ecc",
          anchor: rig === "tibialis" ? "双膝全程锁直" : "前脚掌稳踩台阶边缘",
          anchorEn: rig === "tibialis" ? "Knees Locked Straight" : "Forefoot Anchored on Step Edge",
          moveJoints: [footL], lockJoints: rig === "tibialis" ? [kneeL] : [],
          axis: [this.v3(footL.x - 0.12, footL.y, footL.z), this.v3(footL.x + 0.12, footL.y, footL.z)],
          arrowPos: footL.clone().add(this.v3(0, 0.06, 0.06)), arrowDir: this.v3(0, downPhase ? -1 : 1, 0), arrowColor: stageCol
        };
      } else if (rig === "medball") {
        kinSpec = {
          joint: style === "slam" ? "肩/核心纯向心爆发下砸" : "胸/肘爆发推射 + 弹性接球",
          jointEn: style === "slam" ? "Overhead Lat/Core Explosive Slam" : "Explosive Chest Pass + Elastic Catch",
          anchor: "手腕中立位 · 保护 TFCC", anchorEn: "Neutral Wrists · TFCC-Safe",
          moveJoints: [shL, elbL], lockJoints: [],
          arrowPos: P.medball.position.clone().add(this.v3(0, 0.18, 0)),
          arrowDir: style === "slam" ? this.v3(0, -1, 0.2) : this.v3(0, 0, 1), arrowColor: stageCol
        };
      } else if (rig === "hangboard") {
        focusCam = style === "block"
          ? { tx: 0.12, ty: 0.66, tz: 0.14, az: 0.68, pol: 1.24, r: 1.85 }
          : { tx: 0, ty: 1.72, tz: 0.12, az: 0.55, pol: 1.22, r: 2.35 };
        kinSpec = {
          joint: style === "block" ? "指屈肌克服性等长上拉" : (style === "density40" ? "A2/A4 滑轮 40% 剪切重塑" : "指屈肌 90% 极限等长募集"),
          jointEn: style === "block" ? "Finger Flexors Overcoming Iso Pull" : (style === "density40" ? "A2/A4 Pulley 40% Collagen Remodel" : "Finger Flexors 90% Max Iso"),
          anchor: style === "density40" ? "双脚踩地控 40% 拉力" : "沉肩激活 · 严禁全扣",
          anchorEn: style === "density40" ? "Feet on Floor (~40% Load)" : "Active Shoulders · Strict Half-Crimp",
          moveJoints: [handL], lockJoints: style === "density40" ? [footL, footR] : [shL, shR],
          arrowPos: handL.clone().add(this.v3(0, style === "block" ? 0.08 : -0.14, 0)), arrowDir: this.v3(0, style === "block" ? 1 : -1, 0), arrowColor: stageCol
        };
      } else if (rig === "hip_mobility" || rig === "adductor") {
        focusCam = { tx: 0, ty: rig === "adductor" ? 0.68 : 0.40, tz: 0.22, az: 0.45, pol: 1.12, r: 2.05 };
        kinSpec = {
          joint: rig === "adductor" ? "髋关节内收夹紧" : (style === "90_90" ? "双髋 90/90 同步内外旋" : "髋关节屈曲外展前屈"),
          jointEn: rig === "adductor" ? "Hip Adduction Squeeze" : (style === "90_90" ? "Bilateral 90/90 Hip Int/Ext Rotation" : "Straddle Hip Flexion / Pancake"),
          anchor: "脊柱挺直 · 不弓下背", anchorEn: "Tall Spine · Hinge From Hips",
          moveJoints: [hipL, hipR], lockJoints: [pelvis],
          arrowPos: kneeL, arrowDir: this.v3(rig === "adductor" ? -1 : 0.6, 0.2, 0), arrowColor: stageCol
        };
      } else if (rig === "leg_curl" || rig === "nordic") {
        focusCam = { tx: 0, ty: 0.56, tz: -0.22, az: 1.25, pol: 1.26, r: 2.05 };
        kinSpec = {
          joint: rig === "nordic" ? "膝关节极慢离心抗伸展 (腘绳肌)" : "膝关节主动屈曲 (腘绳肌顶峰)",
          jointEn: rig === "nordic" ? "Knee Slow Eccentric Control (Hamstrings)" : "Knee Flexion Isolation (Hamstrings)",
          anchor: rig === "nordic" ? "肩-髋-膝成一直线不折髋" : "骨盆紧压垫面不抬臀",
          anchorEn: rig === "nordic" ? "Straight Shoulder-Hip-Knee Line" : "Pelvis Glued to Pad",
          moveJoints: [kneeL, kneeR], lockJoints: [pelvis],
          axis: [kneeR, kneeL],
          arrowPos: rig === "nordic" ? chest : footL,
          arrowDir: rig === "nordic" ? this.v3(0, downPhase ? -0.4 : 0.4, downPhase ? 1 : -1) : this.v3(0, downPhase ? -1 : 1, 0),
          arrowColor: stageCol
        };
      } else if (rig === "copenhagen") {
        focusCam = { tx: 0, ty: 0.34, tz: -0.08, az: 0.95, pol: 1.18, r: 2.05 };
        kinSpec = {
          joint: "上方髋内收肌等长抗重力", jointEn: "Top-Leg Hip Adductor Isometric Hold",
          anchor: "下肘稳撑地面 · 骨盆绷直不掉胯", anchorEn: "Forearm Planted · Straight Pelvis Line",
          moveJoints: [hipL], lockJoints: [elbR, footL],
          arrowPos: pelvis.clone().add(this.v3(0, 0.08, 0)), arrowDir: this.v3(0, 1, 0), arrowColor: "#10b981"
        };
      } else if (rig === "pallof") {
        focusCam = { tx: 0.08, ty: 1.22, tz: 0.20, az: 0.52, pol: 1.24, r: 2.15 };
        kinSpec = {
          joint: style === "chop" ? "胸椎 + 腹斜肌斜向旋转发力" : "核心抗旋转等长刚性 (防被绳索拉偏)",
          jointEn: style === "chop" ? "Thoracic & Oblique Diagonal Chop" : "Core Anti-Rotation Bracing",
          anchor: style === "chop" ? "双臂伸直做刚性杠杆" : "骨盆与双肩锁正前方",
          anchorEn: style === "chop" ? "Straight Arms · Rotate From Core" : "Pelvis & Shoulders Locked Square",
          moveJoints: style === "chop" ? [chest] : [handL], lockJoints: [pelvis],
          axis: style === "chop" ? [pelvis, chest] : null, axialSpin: style === "chop",
          arrowPos: handL, arrowDir: style === "chop" ? this.v3(-0.7, -0.7, 0) : this.v3(0, 0, downPhase ? -1 : 1), arrowColor: stageCol
        };
      } else if (rig === "hanging_leg_raise" || rig === "reverse_squat") {
        focusCam = rig === "reverse_squat" ? { tx: 0, ty: 0.36, tz: 0.24, az: 1.18, pol: 1.22, r: 1.95 } : null;
        kinSpec = {
          joint: rig === "reverse_squat" ? "髋屈肌 + 下腹主动屈髋拉膝" : "骨盆后倾卷腹 + 屈髋举腿",
          jointEn: rig === "reverse_squat" ? "Hip Flexors Active Knee Pull" : "Posterior Pelvic Tilt + Leg Raise",
          anchor: rig === "reverse_squat" ? "下背紧贴地面不反弓" : "沉肩悬垂零前后惯性晃动",
          anchorEn: rig === "reverse_squat" ? "Low Back Flat on Floor" : "Strict Hang · Zero Body Swing",
          moveJoints: [hipL, hipR], lockJoints: [chest],
          axis: [hipR, hipL],
          arrowPos: footL, arrowDir: this.v3(0, downPhase ? -1 : 1, rig === "reverse_squat" ? (downPhase ? 1 : -1) : 0.3), arrowColor: stageCol
        };
      } else if (rig === "rings") {
        kinSpec = {
          joint: style === "support" ? "肩胛下沉 + 吊环外旋 (RTO)" : "肩关节全幅度伸展翻转",
          jointEn: style === "support" ? "Scapular Depression + RTO Ring Turnout" : "Full Shoulder Extension Rotation",
          anchor: "双肘锁直 · 核心刚性控制", anchorEn: "Locked Elbows · Controlled Tempo",
          moveJoints: [shL, shR], lockJoints: [handL, handR],
          axis: [shR, shL],
          arrowPos: pelvis, arrowDir: style === "support" ? this.v3(0, 1, 0) : this.v3(0, 0.5, 0.8), arrowColor: stageCol
        };
      } else if (rig === "plyo") {
        kinSpec = {
          joint: "踝 + 膝 + 髋 超等长弹性回弹 (SSC)", jointEn: "Ankle-Knee-Hip Elastic SSC Rebound",
          anchor: "前脚掌短触地 · 膝对准脚尖不内扣", anchorEn: "Forefoot Spring Contact · Knee Tracks Toes",
          moveJoints: [footL, kneeL], lockJoints: [],
          arrowPos: pelvis, arrowDir: this.v3(0, 1, style === "drop_jump" || style === "box_jump" ? 0.5 : 0), arrowColor: stageCol
        };
      } else if (rig === "climbing") {
        kinSpec = {
          joint: "髋贴壁重心转移 + 动态抓大斜面", jointEn: "Hip-to-Wall Weight Shift + Deadpoint",
          anchor: "锁定脚点与支撑手 · 沉髋发力", anchorEn: "Drive From Feet · Lock Support Hand",
          moveJoints: [handL, pelvis], lockJoints: [handR, footL],
          arrowPos: handL, arrowDir: this.v3(0.1, 1, -0.3), arrowColor: stageCol
        };
      } else if (rig === "c2_row") {
        kinSpec = {
          joint: "发力顺序: 60%蹬腿 → 20%后仰 → 20%拉臂", jointEn: "Sequence: 60% Legs → 20% Hinge → 20% Arms",
          anchor: "手指轻勾手柄 · 严禁死攥防炸前臂", anchorEn: "Light Hook Grip · Spare Forearms",
          moveJoints: [kneeL, hipL], lockJoints: [footL],
          arrowPos: handL, arrowDir: this.v3(0, 0, downPhase ? 1 : -1), arrowColor: stageCol
        };
      } else if (rig === "atg_sled") {
        kinSpec = {
          joint: "膝关节纯向心伸直倒走 (零离心无DOMS)", jointEn: "Pure Concentric Knee Extension (Zero DOMS)",
          anchor: "脚尖→脚跟滚动每步锁直膝盖", anchorEn: "Toe-to-Heel Roll · Full Knee Lockout",
          moveJoints: [kneeL, kneeR], lockJoints: [],
          arrowPos: pelvis, arrowDir: this.v3(0, 0, -1), arrowColor: "#10b981"
        };
      } else if (rig === "carry") {
        kinSpec = {
          joint: "核心抗侧屈 + 肩胛下沉稳定", jointEn: "Anti-Lateral Core + Packed Scapulae",
          anchor: "双肩水平不耸肩不歪斜", anchorEn: "Level Shoulders · Packed Down & Back",
          moveJoints: [pelvis], lockJoints: [shL, shR],
          arrowPos: chest, arrowDir: this.v3(0, 0, 1), arrowColor: "#f59e0b"
        };
      } else if (rig === "bike" || rig === "run") {
        kinSpec = {
          joint: rig === "bike" ? "下肢稳态踩踏 (85 RPM · Zone 2)" : "高步频轻落地 (178 SPM · Zone 2)",
          jointEn: rig === "bike" ? "Steady Zone 2 Cadence (85 RPM)" : "High-Cadence Zone 2 Run (178 SPM)",
          anchor: "全程鼻呼吸 · 严守 65–72% HRmax", anchorEn: "Nasal Breathing · 65–72% HRmax",
          moveJoints: [kneeL, footL], lockJoints: [],
          arrowPos: footL, arrowDir: this.v3(0, 0.3, 1), arrowColor: "#10b981"
        };
      } else {
        kinSpec = {
          joint: style === "pilates" ? "骨盆中立位 + 核心分节控腿" : "深呼吸副交感神经降噪恢复",
          jointEn: style === "pilates" ? "Neutral Pelvis + Reformer Leg Control" : "Parasympathetic Recovery Breathing",
          anchor: style === "pilates" ? "腰椎中立不塌腰" : "全身彻底放松 · 拉高次日 HRV",
          anchorEn: style === "pilates" ? "Neutral Lumbar · Ribcage Breath" : "Full Relaxation · Boost Next-Day HRV",
          moveJoints: style === "pilates" ? [hipL, hipR] : [chest], lockJoints: [pelvis],
          arrowPos: style === "pilates" ? footL : chest.clone().add(this.v3(0, 0.14, 0)),
          arrowDir: style === "pilates" ? this.v3(0, 0.3, downPhase ? -1 : 1) : this.v3(0, 1, 0),
          arrowColor: stageCol
        };
      }
    }

    this._activeFocus = focusCam || { tx: 0, ty: camTargetY, tz: 0, az: this._fullCam.az, pol: this._fullCam.pol, r: this._fullCam.r };
    this.updateKinematics(kinSpec, p);

    // Update Active Muscle Colors + Striated Myofibril Relief (Medical Atlas / Human / Slate)
    const isAtlas = this.bodyTheme === "atlas";
    const restHex = isAtlas ? 0x8d5b5d : (this.bodyTheme === "slate" ? 0x8092ab : 0xc28f71);
    const restBump = isAtlas ? 0.0052 : 0.0020;
    if (M.mats && M.mats.skin) {
      M.mats.skin.color.setHex(isAtlas ? 0xd8d0c3 : (this.bodyTheme === "slate" ? 0x7688a1 : 0xc89678));
    }
    Object.entries(M.mMats).forEach(([k, mat]) => {
      if (tendon.includes(k)) {
        mat.color.setHex(0x10b981); mat.emissive.setHex(0x047857); mat.emissiveIntensity = 0.50 + pulseAmt * 0.52; mat.bumpScale = 0.0095;
      } else if (prim.includes(k)) {
        mat.color.setHex(0xdc2626); mat.emissive.setHex(0x991b1b); mat.emissiveIntensity = 0.32 + pulseAmt * 0.58; mat.bumpScale = 0.0110;
      } else if (sec.includes(k)) {
        mat.color.setHex(0xf59e0b); mat.emissive.setHex(0x9a3412); mat.emissiveIntensity = 0.18 + pulseAmt * 0.28; mat.bumpScale = 0.0075;
      } else {
        mat.color.setHex(isAtlas && k === "patellar" ? 0xdce4ed : restHex);
        mat.emissive.setHex(0x000000); mat.emissiveIntensity = 0; mat.bumpScale = restBump;
      }
    });
    // Subtle translucent X-ray shorts whenever glutes are firing (or in medical atlas mode)
    const gluteActive = isAtlas || prim.includes("glutes") || sec.includes("glutes");
    if (M.mats && M.mats.shorts) {
      if (M.mats.shorts.transparent !== gluteActive) {
        M.mats.shorts.transparent = gluteActive;
        M.mats.shorts.needsUpdate = true;
      }
      M.mats.shorts.opacity = (prim.includes("glutes") || sec.includes("glutes")) ? 0.42 : (isAtlas ? 0.62 : 1.0);
    }
    // Sync Z-Anatomy GLB muscle colors when loaded
    if (this._glbAtlas.status === "ready") {
      this.updateGLBMuscleColors(prim, sec, tendon, pulseAmt);
    }

    // Update Live 3D HUD overlay text
    const phEl = document.getElementById("bio3dPhase");
    const metEl = document.getElementById("bio3dMetric");
    if (phEl) { phEl.textContent = "● " + hudTx(stage); phEl.style.color = stageCol; }
    if (metEl) {
      const kFlex = 180 - this.angleDeg3D(hipL, kneeL, footL);
      metEl.textContent = hudTx(metric || `膝屈曲 ${kFlex}°`);
    }
  },

  updateCamera() {
    if (!this.camera) return;
    const { az, pol, r, tx, ty, tz } = this.cam;
    const sinP = Math.sin(pol);
    this.camera.position.set(
      tx + r * sinP * Math.sin(az),
      ty + r * Math.cos(pol),
      tz + r * sinP * Math.cos(az)
    );
    this.camera.lookAt(tx, ty, tz);

    // Auto-Ghosting Wall Occlusion Guard (v6.6): if camera orbits behind ANY wall, fade wall to clear glass!
    if (this.props) {
      const camZ = this.camera.position.z;
      const bw = this.props.boulderWall;
      if (bw && bw.visible && bw.userData && bw.userData.wallPanelMat) {
        // Climber is at z ~ 0.12, overhanging wall is at z ~ 0.42 -> camera at z > 0.25 is BEHIND the wall!
        const occluded = camZ > 0.22;
        bw.userData.wallPanelMat.opacity = occluded ? 0.14 : 0.88;
        bw.userData.wallPanelMat.depthWrite = !occluded;
      }
      const rw = this.props.reboundWall;
      if (rw && rw.visible && rw.userData && rw.userData.rwPanelMat) {
        // Compute world Z of reboundWall panel (local z = 1.25 * scale.z + rw.position.z)
        const wallZ = rw.position.z + 1.25 * (rw.scale.z || 1);
        const athleteZ = tz;
        // Wall is between camera and athlete if camera and athlete lie on opposite sides of wallZ!
        const occluded = (camZ - wallZ) * (athleteZ - wallZ) < 0;
        rw.userData.rwPanelMat.opacity = occluded ? 0.13 : 0.86;
        rw.userData.rwPanelMat.depthWrite = !occluded;
      }
    }
  },

  applyCameraFraming() {
    const src = (this.focusMode && this._activeFocus) ? this._activeFocus : this._fullCam;
    this.cam.tx = src.tx ?? 0;
    this.cam.ty = src.ty ?? 0.95;
    this.cam.tz = src.tz ?? 0;
    this.cam.az = src.az ?? 0.68;
    this.cam.pol = src.pol ?? 1.24;
    this.cam.r = src.r ?? 2.95;
    this.updateCamera();
    const fBtn = document.getElementById("bio3dFocusBtn");
    if (fBtn) {
      fBtn.className = "btn btn-sm " + (this.focusMode ? "btn-primary" : "");
      fBtn.textContent = this.focusMode ? t("🎯 聚焦主关节", "🎯 Focus Joint") : t("🧍 全身视角", "🧍 Full Body");
    }
  },

  toggleFocusMode() {
    this.focusMode = !this.focusMode;
    this.autoOrbit = false;
    this.applyCameraFraming();
  },

  toggleBodyTheme() {
    const order = ["atlas", "human", "slate"];
    const cur = order.includes(this.bodyTheme) ? this.bodyTheme : "atlas";
    this.bodyTheme = order[(order.indexOf(cur) + 1) % order.length];
    studioStorage.setItem("apex_3d_theme", this.bodyTheme);
    const isS = this.bodyTheme === "slate";
    if (this.mannequin && this.mannequin.mats) {
      this.mannequin.mats.skin.roughness = isS ? 0.48 : 0.56;
      this.mannequin.mats.skin.metalness = isS ? 0.12 : 0.04;
      this.mannequin.mats.hair.color.setHex(isS ? 0x263245 : 0x1b202b);
    }
    this.syncActiveBodyVisibility();
    if (this.mannequin && this.renderer) {
      this.applyPose(this.phase);
      this.renderer.render(this.scene, this.camera);
    }
  },

  toggleKinematics() {
    this.showKinematics = !this.showKinematics;
    const kBtn = document.getElementById("bio3dKinBtn");
    if (kBtn) {
      kBtn.className = "btn btn-sm " + (this.showKinematics ? "btn-emerald" : "");
      kBtn.textContent = this.showKinematics ? t("📐 关节轨迹 开", "📐 Vectors ON") : t("📐 关节轨迹 关", "📐 Vectors OFF");
    }
    if (this.mannequin && this.renderer) {
      this.applyPose(this.phase);
      this.renderer.render(this.scene, this.camera);
    }
  },

  setCameraPreset(preset) {
    this.autoOrbit = false;
    const baseR = (this.focusMode && this._activeFocus) ? this._activeFocus.r : 2.95;
    if (preset === "focus") { this.focusMode = true; this.applyCameraFraming(); return; }
    if (preset === "full")  { this.focusMode = false; this.applyCameraFraming(); return; }
    if (preset === "iso")   { this.cam.az = 0.68; this.cam.pol = 1.24; this.cam.r = baseR; }
    if (preset === "front") { this.cam.az = 0.0;  this.cam.pol = 1.30; this.cam.r = baseR * 0.96; }
    if (preset === "side")  { this.cam.az = 1.57; this.cam.pol = 1.30; this.cam.r = baseR; }
    if (preset === "back")  { this.cam.az = 3.14; this.cam.pol = 1.28; this.cam.r = baseR * 0.96; }
    if (preset === "top")   { this.cam.az = 0.4;  this.cam.pol = 0.45; this.cam.r = baseR * 1.08; }
    if (preset === "auto")  { this.autoOrbit = true; }
    this.updateCamera();
  },

  scrub(normVal) {
    this.paused = true;
    this.phase = this.clamp(normVal, 0, 0.999);
    const btn = document.getElementById("bio3dPlayBtn");
    if (btn) btn.textContent = "▶ 播放";
    if (this.mannequin && this.renderer) {
      this.applyPose(this.phase);
      this.updateCamera();
      this.renderer.render(this.scene, this.camera);
    }
  },

  async start(containerEl, ex) {
    this.stop();
    this.container = containerEl;
    this.ex = ex;
    this.spec = this.resolveSpec(ex);
    if (!this.spec) {
      containerEl.innerHTML = `<div style="padding:24px; text-align:center; color:#94a3b8; font-size:12.5px;">${t("🎬 此扩展动作暂无 1:1 对应 3D 骨架，已切换为实拍暗夜 GIF 演示。", "🎬 No 1:1 verified 3D rig for this extended exercise — use Dark GIF view.")}</div>`;
      return;
    }
    this.phase = 0;

    try {
      await ThreeLoader.ensure();
    } catch (e) {
      containerEl.innerHTML = `<div style="padding:22px; text-align:center; color:#fde68a; font-size:12.5px;">${t("⚠️ 未检测到本地 media/three.min.js，请确认文件位于 media/three.min.js 或切至 GIF 视图。", "⚠️ Local media/three.min.js not found — place three.min.js in media/ or switch to GIF view.")}</div>`;
      return;
    }

    if (!document.body.contains(containerEl)) return;
    const W = Math.max(1, containerEl.clientWidth || 480);
    const H = Math.max(220, containerEl.clientHeight || 300);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x182c2b);
    scene.fog = new THREE.FogExp2(0x182c2b, 0.052);

    const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 40);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W, H);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    // 4-Point Anatomical Studio Lighting (Key + Cool Fill + Cyan Rim + Hemisphere Bounce)
    scene.add(new THREE.HemisphereLight(0xf4fbf7, 0x34453c, 0.78));
    const keyLight = new THREE.DirectionalLight(0xfff5e8, 1.15);
    keyLight.position.set(2.8, 4.6, 3.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5; keyLight.shadow.camera.far = 14;
    keyLight.shadow.camera.left = -2.2; keyLight.shadow.camera.right = 2.2;
    keyLight.shadow.camera.top = 2.6; keyLight.shadow.camera.bottom = -1.2;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xcbd5e1, 0.42);
    fillLight.position.set(-2.6, 2.2, 2.8);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xabedd3, 0.67);
    rimLight.position.set(-3.0, 2.8, -2.8);
    scene.add(rimLight);

    // Calibrated Gym Studio Floor + Grid
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(3.6, 40),
      new THREE.MeshStandardMaterial({ color: 0x263b37, roughness: 0.88, metalness: 0.08 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(4.8, 8, 0x48615b, 0x31453f);
    grid.position.y = 0.004;
    scene.add(grid);

    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.mannequin = this.buildMannequin();
    this.props = this.buildProps();
    this.kin = this.buildKinematics();
    scene.add(this.mannequin.root);
    scene.add(this.props.grp);
    scene.add(this.kin.grp);

    // Mount Z-Anatomy Medical Atlas GLB if cached, or load non-blocking in background!
    const attachAtlas = (atlas) => {
      if (!atlas || atlas.status !== "ready" || !atlas.root || this.scene !== scene) return;
      if (atlas.root.parent && atlas.root.parent !== scene) atlas.root.parent.remove(atlas.root);
      if (atlas.root.parent !== scene) scene.add(atlas.root);
      this.syncActiveBodyVisibility();
      this.applyPose(this.phase);
      if (this.renderer && this.camera) this.renderer.render(scene, this.camera);
    };
    if (this._glbAtlas.status === "ready") {
      attachAtlas(this._glbAtlas);
    } else {
      this.syncActiveBodyVisibility();
      this.ensureAtlasGLB().then(attachAtlas);
    }

    // Clear previous canvas & mount WebGL canvas
    containerEl.querySelectorAll("canvas").forEach(c => c.remove());
    containerEl.insertBefore(renderer.domElement, containerEl.firstChild);

    // Default full-body camera preset per rig
    if (this.spec.rig === "climbing") this._fullCam = { tx: 0, ty: 1.22, tz: 0.12, az: -2.42, pol: 1.26, r: 2.95 };
    else if (this.spec.rig === "medball") this._fullCam = { tx: 0, ty: 1.05, tz: 0.35, az: 1.48, pol: 1.26, r: 3.15 };
    else if (this.spec.rig === "patellar_iso" || this.spec.rig === "c2_row" || this.spec.rig === "plyo") this._fullCam = { tx: 0, ty: 0.85, tz: 0, az: 1.22, pol: 1.28, r: 3.05 };
    else this._fullCam = { tx: 0, ty: 0.95, tz: 0, az: 0.68, pol: 1.24, r: 2.95 };

    // Pre-evaluate frame 0 so `_activeFocus` is populated, then frame Smart Focus Camera immediately!
    this.applyPose(0);
    this.applyCameraFraming();

    // Pointer / Touch / Wheel 360° Orbit Controls
    const onDown = (e) => {
      const pt = e.touches ? e.touches[0] : e;
      this.drag = { active: true, x: pt.clientX, y: pt.clientY };
      this.autoOrbit = false;
    };
    const onMove = (e) => {
      if (!this.drag.active) return;
      const pt = e.touches ? e.touches[0] : e;
      const dx = pt.clientX - this.drag.x, dy = pt.clientY - this.drag.y;
      this.drag.x = pt.clientX; this.drag.y = pt.clientY;
      this.cam.az -= dx * 0.009;
      this.cam.pol = this.clamp(this.cam.pol - dy * 0.008, 0.22, 1.52);
      this.updateCamera();
    };
    const onUp = () => { this.drag.active = false; };
    const onWheel = (e) => {
      e.preventDefault();
      this.cam.r = this.clamp(this.cam.r + e.deltaY * 0.0022, 0.95, 5.2);
      this.updateCamera();
    };
    const onDbl = () => this.setCameraPreset("iso");

    containerEl.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    containerEl.addEventListener("touchstart", onDown, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onUp);
    containerEl.addEventListener("wheel", onWheel, { passive: false });
    containerEl.addEventListener("dblclick", onDbl);
    this._boundHandlers = { containerEl, onDown, onMove, onUp, onWheel, onDbl };

    this.lastTs = performance.now();
    const loop = (ts) => {
      if (!this.renderer || !document.body.contains(containerEl)) { this.stop(); return; }
      const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
      this.lastTs = ts;
      if (!this.paused) {
        this.phase = (this.phase + (dt * this.speed) / 3.4) % 1;
        const sc = document.getElementById("bio3dScrubber");
        if (sc) sc.value = Math.round(this.phase * 1000);
      }
      if (this.autoOrbit) this.cam.az += dt * 0.55;
      this.applyPose(this.phase);
      this.updateCamera();
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  },

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    if (this._boundHandlers) {
      const { containerEl, onDown, onMove, onUp, onWheel, onDbl } = this._boundHandlers;
      containerEl.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      containerEl.removeEventListener("touchstart", onDown);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onUp);
      containerEl.removeEventListener("wheel", onWheel);
      containerEl.removeEventListener("dblclick", onDbl);
      this._boundHandlers = null;
    }
    if (this.scene) {
      // Detach cached Z-Anatomy GLB before disposing per-session scene objects (instant remount, zero SkinnedMesh leak!)
      if (this._glbAtlas && this._glbAtlas.root && this._glbAtlas.root.parent === this.scene) {
        this.scene.remove(this._glbAtlas.root);
      }
      const keepTex = this._fiberTex;
      this.scene.traverse(obj => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach(m => {
            if (m.map && m.map !== keepTex) m.map.dispose();
            if (m.bumpMap && m.bumpMap !== keepTex) m.bumpMap.dispose();
            m.dispose();
          });
        }
      });
      this.scene = null;
      this.mannequin = null;
      this.props = null;
      this.kin = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
  }
};

/* =========================================================
   DRAWER: 3D MANNEQUIN + DARK GIF + 2D VISUALIZER + MEDIA UPLOAD
   ========================================================= */
function setGlobalVisualPref(mode) {
  BioRig3D.viewMode = (mode === "biorig" ? "smart" : mode);
  studioStorage.setItem("apex_visual_pref_v53", BioRig3D.viewMode);
  renderLibraryPrefUI();
  if (APP.currentDrawerExId && document.getElementById("drawerBackdrop").classList.contains("open")) {
    openDrawer(APP.currentDrawerExId);
  }
  const msgMap = {
    smart: t("🌟 智能默认：核心内置库优先高精度 3D 人偶，GitHub 扩展库优先原厂 GIF", "🌟 Smart Default: 3D Mannequin for Core, Native GIF for Extended"),
    rig3d: t("🧊 已切换为：全局优先 Three.js 3D 可旋转肌肉人偶", "🧊 Global Mode: Three.js 360° 3D Mannequin"),
    gif_dark: t("🎬 已切换为：优先 3D 动图 GIF（无 GIF 自动切 3D 人偶）", "🎬 Global Mode: GIF First (3D fallback if no GIF)")
  };
  toast(msgMap[BioRig3D.viewMode] || t("已更新默认可视化模式", "Visual preference updated"));
}

function renderLibraryPrefUI() {
  const el = document.getElementById("globalVisualPref");
  if (!el) return;
  el.innerHTML = `
    <div class="view-seg" title="${t("全局默认演示引擎", "Default Visual Engine")}">
      <button class="${BioRig3D.viewMode === "smart" ? "active" : ""}" onclick="setGlobalVisualPref('smart')">${t("🌟 智能(核心3D/扩展GIF)", "🌟 Smart (Core 3D / Ext GIF)")}</button>
      <button class="${BioRig3D.viewMode === "rig3d" ? "active" : ""}" onclick="setGlobalVisualPref('rig3d')">${t("🧊 全3D人偶", "🧊 All 3D")}</button>
      <button class="${BioRig3D.viewMode === "gif_dark" ? "active" : ""}" onclick="setGlobalVisualPref('gif_dark')">${t("🎬 全GIF优先", "🎬 GIF First")}</button>
    </div>
  `;
}

function hasVerified3D(ex) {
  if (!ex) return false;
  if (ex.tier === "core") return true;
  return !!(ex.rig_verified === true && ex.rig_spec && ex.rig_spec.rig);
}

function openDrawer(exId) {
  const ex = APP.exMap[exId];
  if (!ex) return;
  APP.currentDrawerExId = exId;
  const can3D=hasVerified3D(ex);
  const hasAnimation=Boolean(mediaSrc(ex.media_file) || remoteDemo(ex));
  const prefer3D=BioRig3D.viewMode==="rig3d" || (BioRig3D.viewMode==="smart" && ex.tier==="core");
  APP.drawerView=can3D && (prefer3D || !hasAnimation) ? "rig3d" : "gif_dark";
  renderDrawerContent();
  document.getElementById("drawerBackdrop").classList.add("open");
}

function closeDrawer() {
  BioRig3D.stop();
  document.getElementById("drawerBackdrop").classList.remove("open");
}

function setDrawerView(mode) {
  APP.drawerView = mode;
  renderDrawerContent();
}

function toggle3DPause() {
  BioRig3D.paused = !BioRig3D.paused;
  const btn = document.getElementById("bio3dPlayBtn");
  if (btn) btn.textContent = BioRig3D.paused ? "▶ 播放" : "⏸ 暂停";
}
function cycle3DSpeed() {
  const speeds = [1.0, 0.5, 0.25];
  BioRig3D.speed = speeds[(speeds.indexOf(BioRig3D.speed) + 1) % speeds.length];
  const btn = document.getElementById("bio3dSpeedBtn");
  if (btn) btn.textContent = `⚡ ${BioRig3D.speed}×`;
}

// Shared movement principles are labelled by family. The execution sequence belongs to the selected exercise.
const teachingFamilies = [
  [['quad_squat_bilateral','quad_unilateral','quad_extension_iso'], '膝部承受外部屈曲力矩，伸膝肌群产生反向力矩来移动或稳定关节。', 'The knee extensors oppose an external bending moment to move or stabilise the joint.', '确认支撑面稳定；若重复动作中膝部轨迹明显改变，可减轻负重重新建立控制。', 'Use a stable base. Reduce load if knee tracking changes between repetitions.'],
  [['hip_hinge_heavy','hip_hinge_rdl','glute_thrust_bridge'], '髋伸肌群对抗外部阻力。负荷相对髋的位置改变时，髋部需要产生的力矩也会变化。', 'Hip extensors work against resistance. The position of the load changes the torque required at the hip.', '观察髋部位移，避免为了追求更大幅度而用腰背代偿。', 'Track hip movement and avoid adding range by overextending the lower back.'],
  [['chest_press_flat','chest_press_incline','chest_press_dip','shoulder_press_vertical'], '推举时肩部与肘部共同传递力量。支撑面、推力方向和手臂角度会改变各关节的负荷。', 'Presses transmit force through the shoulder and elbow. Support, direction and arm angle affect joint loading.', '先建立稳定的手部支撑或握持；只在能够控制返回的范围内发力。', 'Establish a secure hand position and use a range you can control on return.'],
  [['back_horizontal_row','back_vertical_pull','back_pullover_lat'], '拉动时上臂相对躯干移动，肩胛随之运动；不同拉力方向改变背部肌群的作用。', 'During pulls the upper arm moves relative to the trunk while the scapula moves with it. The line of pull changes muscular demand.', '保持躯干可控，不用猛然后仰或耸肩完成最后一段。', 'Keep the trunk controlled. Avoid finishing the pull with a sudden lean or shrug.'],
  [['shoulder_lateral','shoulder_rear_rotator','chest_fly_adduction'], '手臂与阻力方向之间的距离决定肩部的力臂，相同重量在不同角度的难度不同。', 'The perpendicular distance to the line of resistance changes the shoulder moment arm and difficulty through the motion.', '用能够平稳回程的重量；不要用甩臂追求幅度。', 'Choose resistance you can lower smoothly and avoid swinging for extra range.'],
  [['biceps_elbow_flex','triceps_elbow_ext','hamstring_knee_flex','calf_plantar_flex','tibialis_dorsi','forearm_wrist_grip'], '阻力对主要活动关节产生转动力矩。控制去程和回程，可以观察目标关节是否承担了动作。', 'Resistance creates torque about the working joint. A controlled return makes compensation easier to identify.', '固定支撑点，留意相邻关节是否开始摆动借力。', 'Keep the support stable and watch for swinging at adjacent joints.'],
  [['core_anti_rot_carry','core_flexion_hang','hip_adductor_abductor'], '躯干和骨盆需要在外力下稳定或产生受控位移，支点及肢体长度会改变难度。', 'The trunk and pelvis stabilise or move under control. Support points and limb length affect demand.', '以能保持动作轨迹的幅度开始；不要用摆荡完成重复。', 'Start within a range you can control without using momentum.'],
  [['mobility_hip_spine','recovery_modality'], '观察姿势、呼吸和活动范围随动作的变化，可帮助比较不同时间的活动感受。', 'Observing posture, breathing and range gives a repeatable way to compare how movement feels over time.', '缓慢进入可控范围，避免强压关节或把疼痛当作进步标志。', 'Enter the range gradually. Avoid forcing a joint or treating pain as progress.'],
  [['climbing_finger_board','climbing_wall_boulder'], '握型、支点和足部承重会改变手指承受的外部负荷。比较训练时，应同时考虑握型、负重和持续时间。', 'Grip position, holds and foot support alter finger loading. Compare grip, load and duration together.', '指部出现新发局部疼痛时停止该次负荷，并记录位置与出现时间。', 'Stop the loaded effort if new focal finger pain appears. Note where and when it occurred.'],
  [['cardio_steady_z2','cardio_hiit_z45'], '强度、持续时间和间歇共同决定一节有氧训练的负荷。相同配速下的主观感受也值得记录。', 'Intensity, duration and recovery intervals together describe aerobic workload. Effort at a comparable pace is useful context.', '比较相同设备或路线上的记录；不要仅依据一次心率读数调整整个计划。', 'Compare similar equipment or routes and avoid basing a whole plan on a single heart-rate reading.'],
  [['plyo_bone_impact','plyo_upper_bone'], '快速发力需要在较短时间内施力。落地或接球时的制动也是动作的一部分。', 'Explosive movements require force in a short time. Deceleration during landing or catching is part of the task.', '留足净空、检查地面与器材；动作失去控制时结束这一组。', 'Check the landing space and equipment. End the set if control deteriorates.']
];
const teachingEscape = value => String(value ?? '').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
function teachingSteps(ex) {
  const steps = isEn() && ex.cues_en?.length ? ex.cues_en : ex.cues;
  return Array.isArray(steps) ? steps.filter(Boolean) : [];
}
function teachingCard(ex) {
  const family=teachingFamilies.find(group=>group[0].includes(ex.equiv_group));
  const steps=teachingSteps(ex);
  const principle=family ? t(family[1],family[2]) : t('观察支撑点、受力方向与关节运动，再与下方动作步骤对照。','Compare the support, direction of resistance and joint motion with the steps below.');
  const warning=family ? t(family[3],family[4]) : t('从能够控制的动作范围开始。','Start in a range you can control.');
  return `<section class="teach-card"><h3>${t('动作教学','Movement guide')}</h3>
   ${steps.length?`<div class="teach-steps"><div><b id="teachCount"></b><span>${t('动作分解','Step by step')}</span></div><p id="teachCue"></p><nav><button type="button" onclick="showTeachStep(-1)">‹ ${t('上一步','Previous')}</button><button type="button" onclick="showTeachStep(1)">${t('下一步','Next')} ›</button></nav></div>`:''}
   <h4>${t('科学原理 · 动作类别','Mechanics · movement family')}</h4><p>${teachingEscape(principle)}</p>
   <h4>${t('注意事项','What to watch')}</h4><p>${teachingEscape(warning)}</p></section>`;
}
function showTeachStep(delta) {
  const el=document.getElementById('teachCue');if(!el)return;
  const steps=teachingSteps(APP.exMap[APP.currentDrawerExId]);
  const idx=Math.max(0,Math.min(steps.length-1,Number(el.dataset.step||0)+delta));
  el.dataset.step=idx;el.textContent=steps[idx];document.getElementById('teachCount').textContent=(idx+1)+' / '+steps.length;
  const buttons=el.nextElementSibling.querySelectorAll('button');buttons[0].disabled=idx===0;buttons[1].disabled=idx===steps.length-1;
}
function remoteDemo(ex) {
  const id=/^gh_\d+-([A-Za-z0-9]{7})\.gif$/.exec(ex.media_file || '')?.[1];
  return id && !studioStart.offline ? 'https://static.exercisedb.dev/media/'+id+'.gif' : '';
}
function pauseDemo(button) {
  const img=document.getElementById('guideGif'),canvas=document.getElementById('guideStill');
  if(!img?.naturalWidth || !canvas)return;
  if(canvas.hidden){canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;canvas.getContext('2d').drawImage(img,0,0);canvas.hidden=false;img.hidden=true;}
  else {canvas.hidden=true;img.hidden=false;}
  button.textContent=canvas.hidden?t('定格观察','Freeze frame'):t('继续播放','Resume');
}
function setDemoStatus(media, state) {
  const stage = media.closest('.guide-stage');
  if (!stage?.isConnected) return;
  stage.dataset.state = state;
  stage.setAttribute('aria-busy', String(state === 'loading'));
  const status = stage.querySelector('[role="status"]');
  status.textContent = state === 'error'
    ? t('演示未能载入，可重试或查看下方动作分解。','Could not load the demo. Retry or use the steps below.')
    : state === 'loading' ? t('正在载入动作演示…','Loading movement demo…') : '';
  const freeze = stage.parentElement.querySelector('.demo-controls button');
  if (freeze) freeze.disabled = state !== 'ready';
}
function retryDemo(button) {
  const media = button.closest('.guide-stage').querySelector('img,video');
  setDemoStatus(media, 'loading');
  if (media.tagName === 'VIDEO') media.load();
  else media.src = media.src;
}
let requestedRecoveryWeek = '';
function labelWeekCells(table){
  const headings=Array.from(table.tHead.rows[0].cells,cell=>cell.textContent.trim());
  for(const row of table.tBodies[0].rows){
    for(const cell of row.cells)if(cell.cellIndex)cell.dataset.column=headings[cell.cellIndex] || '';
  }
}
function weeklyStrip(wk){
  const box=document.getElementById('planOverview');if(!box)return;
  box.innerHTML=`<div class="overview-heading"><h3>${t('整周计划','Week at a glance')}</h3><div><button onclick="selectActiveWeek(APP.activeWeekIdx-1)" ${APP.activeWeekIdx===0?'disabled':''}>‹</button> W${wk.week_num} <button onclick="selectActiveWeek(APP.activeWeekIdx+1)" ${APP.activeWeekIdx===APP.mesocycle.weeks.length-1?'disabled':''}>›</button></div></div>
  <div class="plan-strip">${wk.days.map((d,i)=>`<button aria-pressed="${(APP.pocketMode?APP.pocketDayIdx:APP.dayFilter)===i}" onclick="selectDayFilter(${i});document.getElementById('weekGrid').scrollIntoView({block:'start'})"><small>${wkName(i)} · ${teachingEscape(d.date?.slice(5))}</small><b>${teachingEscape(isEn()?DOM_I18N.toEn(d.title):d.title)}</b><span>${d.items.length} ${t('项','moves')} · ${Number(d.est_dur)||0} min</span>${studioStart.offline?'':'<small data-week-day="'+teachingEscape(d.date)+'"></small>'}</button>`).join('')}</div>`;
  if(!studioStart.offline && wk.days.length){
    requestedRecoveryWeek=wk.days[0].date;
    parent.postMessage({type:'motion-week',start:requestedRecoveryWeek,end:wk.days[wk.days.length-1].date},'*');
  }
}

function renderDrawerContent() {
  BioRig3D.stop();
  const ex = APP.exMap[APP.currentDrawerExId];
  if (!ex) return;
  const hasMedia = !!ex.media_file;
  const can3D = hasVerified3D(ex);
  let activeView = APP.drawerView || (can3D ? "rig3d" : "gif_dark");
  if (!can3D && activeView === "rig3d") activeView = "gif_dark";
  if (!hasMedia && (activeView === "gif_dark" || activeView === "gif_light") && can3D) activeView = "rig3d";
  if (activeView === "biorig") activeView = can3D ? "rig3d" : "gif_dark";

  const spec3d = (can3D && BioRig3D.resolveSpec(ex)) || { prim: [], sec: [], tendon: [], label: ex.name };
  const cgD = ClimbGradeEngine.get();
  const title3d = ex.id === "sp_boulder_project"
    ? t(`仰角极限抱石 ${cgD.project.font}(${cgD.project.v})`, `LIMIT BOULDERING · ${cgD.project.font}(${cgD.project.v})`)
    : (isEn() ? (ex.en_name || ex.name) : (spec3d.label || ex.name));
  const primNames = (spec3d.prim || []).map(k => BioRig3D.muscleLbl(k)).join(" / ");
  const secNames = (spec3d.sec || []).map(k => BioRig3D.muscleLbl(k)).join(" / ");
  const tendNames = (spec3d.tendon || []).map(k => BioRig3D.muscleLbl(k)).join(" / ");

  let stageInner = "";
  let footerToolbar = "";
  if (activeView === "rig3d") {
    stageInner = `
      <div class="stage-readout">
        <div class="bio3d-hud-tl">
          <div style="color:#94a3b8; font-weight:700;">${title3d}</div>
          <div id="bio3dPhase" style="color:#10b981; font-weight:700;">● ${t("正在启动 Three.js 3D 引擎...","Starting Three.js 3D Engine...")}</div>
          <div id="bio3dKin" style="font-size:10px; margin-top:2px; display:none;"></div>
        </div>
        <div class="bio3d-hud-tr" id="bio3dMetric">360° WEBGL</div>
      </div>
      <div class="bio3d-wrap" id="bio3dStage"></div>
        <div class="bio3d-hud-bl">
          <div class="bio3d-legend">
            ${primNames ? `<span style="color:#f87171;">${t("🔴 主发力","🔴 Primary")}: ${primNames}</span>` : ""}
            ${secNames ? ` <span style="color:#fbbf24;">${t("🟠 协同","🟠 Secondary")}: ${secNames}</span>` : ""}
            ${tendNames ? ` <span style="color:#34d399;">${t("🟢 肌腱","🟢 Tendon")}: ${tendNames}</span>` : ""}
          </div>
        </div>
      <div class="scrubber-row">
        <span>${t("3D帧","3D")}</span>
        <input id="bio3dScrubber" type="range" min="0" max="1000" value="0" oninput="BioRig3D.scrub(Number(this.value)/1000)" />
        <span>${t("拖动定格任意角度","Scrub Frame")}</span>
      </div>
    `;
    footerToolbar = `
      <div class="bio3d-cam-bar">
        <div class="stage-playback">
          <button id="bio3dPlayBtn" class="btn btn-sm" onclick="toggle3DPause()">${BioRig3D.paused ? t("▶ 播放","▶ Play") : t("⏸ 暂停","⏸ Pause")}</button>
          <button id="bio3dSpeedBtn" class="btn btn-sm" onclick="cycle3DSpeed()">⚡ ${BioRig3D.speed}×</button>
          <button id="bio3dFocusBtn" class="btn btn-sm ${BioRig3D.focusMode ? "btn-primary" : ""}" onclick="BioRig3D.toggleFocusMode()">${BioRig3D.focusMode ? t("🎯 聚焦主关节","🎯 Focus Joint") : t("🧍 全身视角","🧍 Full Body")}</button>
          <button id="bio3dKinBtn" class="btn btn-sm ${BioRig3D.showKinematics ? "btn-emerald" : ""}" onclick="BioRig3D.toggleKinematics()">${BioRig3D.showKinematics ? t("📐 关节轨迹 开","📐 Vectors ON") : t("📐 关节轨迹 关","📐 Vectors OFF")}</button>
          <button id="bio3dThemeBtn" class="btn btn-sm ${BioRig3D.bodyTheme === "atlas" ? (BioRig3D._glbAtlas.status === "ready" ? "btn-primary" : "btn-amber") : ""}" onclick="BioRig3D.toggleBodyTheme()">${BioRig3D.bodyTheme === "atlas" ? (BioRig3D._glbAtlas.status === "ready" ? t("🧬 医疗解剖(GLB)","🧬 Atlas GLB") : t("🧬 医疗解剖风","🧬 Medical Atlas")) : (BioRig3D.bodyTheme === "human" ? t("🧍 拟真人体","🧍 Human") : t("🗿 暗夜雕塑","🗿 Slate"))}</button>
        </div>
        <div class="stage-angles">
          <button class="pill" style="padding:3px 7px; font-size:10.5px;" onclick="BioRig3D.setCameraPreset('iso')">45°</button>
          <button class="pill" style="padding:3px 7px; font-size:10.5px;" onclick="BioRig3D.setCameraPreset('front')">${t('正面','Front')}</button>
          <button class="pill" style="padding:3px 7px; font-size:10.5px;" onclick="BioRig3D.setCameraPreset('side')">${t('侧面','Side')}</button>
          <button class="pill" style="padding:3px 7px; font-size:10.5px;" onclick="BioRig3D.setCameraPreset('back')">${t('背面','Back')}</button>
          <button class="pill" style="padding:3px 7px; font-size:10.5px;" onclick="BioRig3D.setCameraPreset('top')">${t('俯视','Top')}</button>
          <button class="pill" style="padding:3px 7px; font-size:10.5px; color:var(--cyan);" onclick="BioRig3D.setCameraPreset('auto')">${t('🔄 慢转','🔄 Orbit')}</button>
        </div>
      </div>
    `;
  } else if (hasMedia) {
    const resolvedUrl = mediaSrc(ex.media_file) || remoteDemo(ex);
    if (resolvedUrl) {
      const ext = ex.media_file.split(".").pop().toLowerCase();
      const url = teachingEscape(resolvedUrl);
      const mediaTag = (ext === "mp4" || ext === "webm")
        ? `<video src="${url}" onloadeddata="setDemoStatus(this,'ready')" onerror="setDemoStatus(this,'error')" autoplay loop muted playsinline controls></video>`
        : `<img id="guideGif" referrerpolicy="no-referrer" onload="setDemoStatus(this,'ready')" onerror="setDemoStatus(this,'error')" src="${url}" alt="${teachingEscape(ex.name)}" /><canvas id="guideStill" hidden></canvas>`;
      stageInner = `<div id="guideStage" class="guide-stage" data-state="loading" aria-busy="true">${mediaTag}
        <div class="demo-status"><span role="status">${t('正在载入动作演示…','Loading movement demo…')}</span>
          <button type="button" class="btn" onclick="retryDemo(this)">${t('重新加载','Retry')}</button>
        </div></div>`;
      footerToolbar = `<div class="demo-controls"><span>${remoteDemo(ex) && !mediaSrc(ex.media_file) ? 'ExerciseDB · AscendAPI' : t('本地演示','Local demo')}</span>${ext==="gif" ? `<button class="btn" disabled onclick="pauseDemo(this)">${t('定格观察','Freeze frame')}</button>` : ''}</div>`;
    } else {
      stageInner = `<div class="gif-viewport gif-dark" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;color:var(--muted);font-size:12.5px;text-align:center;">
        <div style="font-size:26px;">📦</div>
        <div style="color:var(--text);font-weight:700;">${t("离线备选动作（未内嵌此动作 GIF 以保持单文件轻量）", "Offline Catalog Exercise (GIF not embedded to keep file compact)")}</div>
        <div style="font-size:11.5px;max-width:380px;">${t("动作要领、目标肌群、PR 换算与换入课表功能均 100% 离线可用；将此动作换入课表并同步电脑后，也可在这里添加自己的动图。", "All cues, muscle targets, PR math & swap-into-plan work 100% offline. Swap it into your plan and re-export from PC to embed its GIF.")}</div>
      </div>`;
      footerToolbar = `<span style="font-size:11px; color:var(--muted);">${t("📱 单文件离线模式 · 可点下方 YouTube / B站搜索在线查看视频", "📱 Standalone Offline Mode · Use YouTube / Bilibili below when online")}</span>`;
    }
  } else {
    stageInner = `<div class="gif-viewport gif-dark" style="display:flex;align-items:center;justify-content:center;padding:28px;color:var(--muted);font-size:12.5px;text-align:center;">${t("暂无已绑定的动作 GIF，请点击上方「🔍 重绑本地GIF」或「📤 上传GIF」。", "No GIF bound yet. Click Pick GIF or Upload above.")}</div>`;
    footerToolbar = `<span style="font-size:11px; color:var(--muted);">${t("此扩展动作未配置 3D 人偶，支持绑定本地或自定义 GIF/视频", "GIF/Video only exercise")}</span>`;
  }

  const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(ex.video_query || ex.en_name + " form")}`;
  const biliUrl = `https://search.bilibili.com/all?keyword=${encodeURIComponent(ex.name + " 动作要领")}`;

  document.getElementById("drawerContent").innerHTML = `
    <div class="drawer-head">
      <div>
        <h2 style="font-size:18px; font-weight:800;">${exName(ex)}</h2>
        <div style="font-size:12px; color:var(--muted); font-family:var(--mono);">${isEn() ? eqLabel(ex.equipment) : exSub(ex)} · ${patLabel(ex.pattern)}</div>
      </div>
      <button class="btn btn-sm" aria-label="${t('关闭动作详情','Close exercise details')}" onclick="closeDrawer()">✕</button>
    </div>

    <div class="badges">
      <span class="badge badge-eq">${eqLabel(ex.equipment)}</span>
      ${(ex.domains || []).map(d => `<span class="badge badge-dom">${domLabel(d)}</span>`).join("")}
      <span class="badge">CNS: ${cnsLabel(ex.cns_load)}</span>
      <span class="badge">${t("握力","Grip")}: ${gripLabel(ex.grip_load)}</span>
      ${ex.cold_conflict ? `<span class="badge" style="color:#93c5fd;border-color:#3b82f6;">${t("❄️ 避开课后4-6h冰浴","❄️ Avoid Cold 4–6h Post")}</span>` : ""}
    </div>

    <div class="anim-stage">
      <div class="anim-toolbar anim-modes">
        <div class="view-seg">
          ${can3D ? `<button class="${activeView === "rig3d" ? "active" : ""}" onclick="setDrawerView('rig3d')">${t("🧊 3D可旋转人偶","🧊 3D Mannequin")}</button>` : ""}
          ${hasMedia ? `
            <button class="${activeView !== "rig3d" ? "active" : ""}" onclick="setDrawerView('gif_light')">${t("动作动图","Animation")}</button>
          ` : ""}
        </div>
        <details class="demo-assets"><summary>${t('演示素材','Demo media')}</summary><div>
        ${isStandalone() ? `<button class="btn btn-sm" onclick="openGifPicker('${ex.id}')">${t("选择动图","Choose GIF")}</button><label class="btn btn-sm">${t("添加图片","Add image")}<input type="file" accept="image/gif,image/webp,image/jpeg,image/png" hidden onchange="uploadMediaFile(this, '${ex.id}')"></label>` : `<div style="display:flex; gap:5px; flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" onclick="openGifPicker('${ex.id}')" title="从本地 GitHub 动图库重新挑选最准的 GIF，或一键解绑">${t("🔍 重绑本地GIF","🔍 Pick GIF")}</button>
          <label class="btn btn-sm btn-emerald" style="cursor:pointer;">
            ${t("📤 上传GIF","📤 Upload")}
            <input type="file" accept=".gif,.mp4,.webm,.webp,.png,.jpg" style="display:none;" onchange="uploadMediaFile(this, '${ex.id}')" />
          </label>
        </div>`}
        </div></details>
      </div>

      ${stageInner}

      <div class="anim-toolbar">${footerToolbar}</div>
    </div>

    ${teachingCard(ex)}
    <div class="sec-block" style="border-color:rgba(56,189,248,0.4);">
      <h4>${t("🎯 实时 PR 换算目标与处方","🎯 Live PR Target & Prescription")}</h4>
      <div style="font-family:var(--mono); font-size:15px; font-weight:800; color:var(--cyan); margin-bottom:4px;">${calcTargetLoad(ex)}</div>
      <div style="font-size:12px; color:var(--muted);">${t("处方：","Rx: ")}${formatRxEn(ex)}${ex.vbt_target ? ` · ${t("监控：","Monitor: ")}${formatVbtEn(ex)}` : ""}</div>
      <div style="margin-top:8px; display:flex; gap:8px; flex-wrap:wrap;">
        ${ex.timer ? `<button class="btn btn-sm btn-primary" onclick="quickLaunchTimer('${ex.id}')">${t("⏱️ 启动专项计时器","⏱️ Launch Timer")} (${exTimerLabel(ex)})</button>` : ""}
        <button class="btn btn-sm btn-emerald" onclick="openSwapModal(-1, -1, '${ex.id}')">${t("🔄 查看同效现场平替","🔄 Smart Equivalent Swaps")} (${equivLabel(inferEquivGroup(ex), ex.pattern)})</button>
        <a class="btn btn-sm" href="${biliUrl}" target="_blank">${t("📺 B站教程","📺 Bilibili")}</a>
        <a class="btn btn-sm" href="${ytUrl}" target="_blank">▶ YouTube</a>
      </div>
    </div>

    ${(() => {
      const mv2 = ex.muscles_v2;
      const rh = ex.recovery_interval_hours || { cns: 28, muscle: 36, tendon: 24 };
      const specTags = SchemaV2.formatSpecializedTags(ex);
      const regs = SchemaV2.getRegressions(ex);
      const mkPills = (arr, cls) => (arr || []).map(k => `<span class="v2-pill ${cls}" title="${k}">${muscleV2Label(k)}</span>`).join("");
      return `
        <div class="sec-block" style="border-color:rgba(16,185,129,0.35);">
          <h4 style="color:var(--emerald);">${t("🧬 Schema v2 生物力学与恢复档案","🧬 Biomechanics & Recovery Profile")} ${ex.schema_version === 2 ? t("(已迁移 v2)","(Schema v2)") : t("(运行时推断)","(Inferred)")}</h4>
          <div class="v2-grid">
            ${mv2 ? `
              <div class="v2-row">
                <span style="color:var(--muted); font-size:11px;">${t("标准肌群:","Muscles:")}</span>
                ${mkPills(mv2.primary, "prim")}
                ${mkPills(mv2.secondary, "sec")}
                ${mkPills(mv2.tendons, "ten")}
              </div>
            ` : ""}
            <div class="v2-row">
              <span style="color:var(--muted); font-size:11px;">${t("恢复时间窗:","Recovery Windows:")}</span>
              <span class="v2-pill spec">🧠 CNS ${rh.cns}h</span>
              <span class="v2-pill spec">💪 ${t("肌群","Muscle")} ${rh.muscle}h</span>
              <span class="v2-pill ten">🛡️ ${t("肌腱","Tendon")} ${rh.tendon}h</span>
            </div>
            ${specTags.length ? `<div class="v2-row">${specTags.map(t => `<span class="v2-pill spec">${t}</span>`).join("")}</div>` : ""}
            ${regs.length ? `
              <div class="v2-row" style="margin-top:2px;">
                <span style="color:var(--muted); font-size:11px;">${t("⏬ 红黄灯退阶链:","⏬ Autoreg Regression Chain:")}</span>
                ${regs.map((rid, idx) => `<button type="button" class="v2-reg-link" onclick="openDrawer('${rid}')">${idx + 1}. ${exName(APP.exMap[rid]) || rid}</button>`).join('<span style="color:var(--muted);">→</span>')}
              </div>
            ` : ""}
          </div>
        </div>
      `;
    })()}

    ${(() => {
      if (!isEn()) {
        return `
          ${ex.science ? `<details class="sec-block"><summary>原动作库训练说明</summary><p>${teachingEscape(ex.science)}</p></details>` : ""}
          <div class="sec-block"><h4>📐 标准动作要领</h4><ul>${(ex.cues || []).map(c => `<li>${c}</li>`).join("") || "<li>暂无</li>"}</ul></div>
          <div class="sec-block" style="border-color:rgba(245,158,11,0.35);"><h4 style="color:var(--amber);">⚠️ 常见代偿雷区</h4><ul>${(ex.pitfalls || []).map(p => `<li>${p}</li>`).join("") || "<li>暂无</li>"}</ul></div>
        `;
      }
      const sciEn = exScience(ex);
      const cuesEn = exCues(ex);
      const pitEn = exPitfalls(ex);
      if (sciEn || cuesEn.length) {
        return `
          ${sciEn ? `<div class="sec-block"><h4>🔬 Scientific Rationale</h4><p>${sciEn}</p></div>` : ""}
          ${cuesEn.length ? `<div class="sec-block"><h4>📐 Key Execution Cues</h4><ul>${cuesEn.map(c => `<li>${c}</li>`).join("")}</ul></div>` : ""}
          ${pitEn.length ? `<div class="sec-block" style="border-color:rgba(245,158,11,0.35);"><h4 style="color:var(--amber);">⚠️ Common Pitfalls</h4><ul>${pitEn.map(p => `<li>${p}</li>`).join("")}</ul></div>` : ""}
        `;
      }
      return `
        <div class="sec-block" style="border-color:rgba(56,189,248,0.32);">
          <h4>📋 Biomechanical & Execution Brief</h4>
          <ul>
            <li><strong>Pattern & Equipment:</strong> ${patLabel(ex.pattern)} · ${eqLabel(ex.equipment)}</li>
            <li><strong>Systemic Demand:</strong> ${cnsLabel(ex.cns_load)} CNS · ${gripLabel(ex.grip_load)} Grip${ex.cold_conflict ? " · Avoid Ice/Cryo for 4–6h post-session" : ""}</li>
            <li><strong>Prescription:</strong> ${formatRxEn(ex)}${ex.vbt_target ? ` · ${formatVbtEn(ex)}` : ""}</li>
            ${ex.muscles_v2?.primary?.length ? `<li><strong>Primary Movers:</strong> ${ex.muscles_v2.primary.map(muscleV2Label).join(", ")}</li>` : ""}
            ${pitEn.length ? `<li><strong>Safety Notes:</strong> ${pitEn.join(" · ")}</li>` : ""}
          </ul>
          ${(ex.science || (ex.cues && ex.cues.length)) ? `
            <details data-no-i18n="1" style="margin-top:9px; font-size:11.5px; color:var(--muted);">
              <summary style="cursor:pointer; color:var(--cyan); font-weight:700;">View Original Extended Library Notes (ZH)</summary>
              ${ex.science ? `<p style="margin-top:6px;">${ex.science}</p>` : ""}
              ${ex.cues?.length ? `<ul style="margin-top:4px;">${ex.cues.map(c => `<li>${c}</li>`).join("")}</ul>` : ""}
            </details>
          ` : ""}
        </div>
      `;
    })()}

    <div style="display:flex; justify-content:space-between; gap:8px; padding-top:8px; border-top:1px solid var(--border);">
      <button class="btn btn-sm" onclick="openExerciseModal('${ex.id}')">${t("✏️ 编辑此动作","✏️ Edit Exercise")}</button>
      <button class="btn btn-sm btn-danger" onclick="deleteExercise('${ex.id}')">${t("🗑️ 删除动作","🗑️ Delete")}</button>
    </div>
  `;

  showTeachStep(0);
  if (activeView === "rig3d") {
    const stage = document.getElementById("bio3dStage");
    if (stage) BioRig3D.start(stage, ex);
  }
}

async function uploadMediaFile(input, exId) {
  const file = input.files && input.files[0];
  if (!file) return;
  if (isStandalone()) {
    if (!["image/gif","image/webp","image/png","image/jpeg"].includes(file.type) || file.size>1024*1024)
      return toast(t("请选择 1 MB 以内的 GIF、WebP、PNG 或 JPEG。","Choose a GIF, WebP, PNG or JPEG up to 1 MB."));
    const reader=new FileReader();
    reader.onload=()=>{
      const ex=APP.exMap[exId];
      ex.media_file="motion_"+Date.now()+"."+file.type.split("/")[1];ex.motion_media=reader.result;
      StandaloneStore.recordCustomExercise(ex);APP.drawerView="gif_dark";renderDrawerContent();renderLibrary();
    };
    reader.onerror=()=>toast(t("无法读取图片","Could not read image"));
    reader.readAsDataURL(file);return;
  }
  if (!APP.online) return toast(t("需要连接平台","Connection required"));
  if (file.size > 15 * 1024 * 1024) return toast("文件过大（建议压缩至 15MB 以内）");
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const ext = file.name.split(".").pop().toLowerCase();
      const res = await apiFetch("/api/upload_media", {
        method: "POST",
        body: JSON.stringify({ ex_id: exId, filename: `${exId}.${ext}`, data_url: reader.result })
      });
      APP.exMap[exId].media_file = res.filename;
      APP.drawerView = "gif_dark";
      renderDrawerContent();
      renderLibrary();
      toast(`✅ 已保存至 media/${res.filename}`);
    } catch (e) { toast("❌ 上传失败: " + e.message); }
  };
  reader.readAsDataURL(file);
}

async function clearExerciseMedia(exId) {
  const ex = { ...APP.exMap[exId], media_file: "" };
  if (APP.online) await apiFetch(`/api/exercises/${exId}`, { method: "PUT", body: JSON.stringify(ex) });
  APP.exMap[exId].media_file = "";
  delete APP.exMap[exId].motion_media;
  StandaloneStore.recordCustomExercise(APP.exMap[exId]);
  const can3D = hasVerified3D(APP.exMap[exId]);
  APP.drawerView = can3D ? "rig3d" : "gif_dark";
  renderDrawerContent();
  renderLibrary();
  toast(can3D ? "🧊 已解绑外部 GIF，切回 Three.js 3D 可旋转肌肉人偶" : "🗑️ 已解绑外部 GIF，可点击重绑或上传新 GIF");
}

/* =========================================================
   LOCAL GITHUB GIF VISUAL PICKER / RE-BIND CONTROLLER (v5.3)
   ========================================================= */
APP.gifPicker = { exId: null, eq: "all" };

function openGifPicker(exId) {
  const ex = APP.exMap[exId];
  if (!ex) return;
  APP.gifPicker = { exId, eq: ex.equipment === "specialty" ? "all" : (ex.equipment || "all") };
  document.getElementById("gifPickerTitle").textContent = isEn() ? `🔍 Pick / Rebind Local GIF for "${exName(ex)}"` : `🔍 为「${ex.name}」挑选/重绑本地 GitHub GIF`;
  document.getElementById("gifPickerSub").textContent = isEn() ? `Exercise: ${ex.en_name} · Bound GIF: ${ex.media_file || "None (using 3D Mannequin)"}` : `原英文名：${ex.en_name} · 当前绑定：${ex.media_file || "未绑定（使用内置 3D 人偶）"}`;
  // Pre-seed search with the most informative English noun token if available
  const cleanTokens = (ex.en_name || "").toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/)
    .filter(w => w.length >= 3 && !["with", "and", "the", "barbell", "dumbbell", "cable", "machine", "standing", "seated", "single", "arm", "leg", "pause", "strict"].includes(w));
  document.getElementById("gifPickerSearch").value = cleanTokens[0] || "";
  renderGifPickerControls();
  renderGifPickerList();
  document.getElementById("gifPickerBackdrop").classList.add("open");
}

function closeGifPicker() { document.getElementById("gifPickerBackdrop").classList.remove("open"); }

function setGifPickerEq(eq) {
  APP.gifPicker.eq = eq;
  renderGifPickerControls();
  renderGifPickerList();
}

function renderGifPickerControls() {
  document.getElementById("gifPickerEqPills").innerHTML = Object.entries(EQUIP_LABELS).map(([k, lbl]) => {
    const shortLbl = isEn() ? (k === "all" ? "All" : eqLabel(k).replace(/\s*\(.*\)/, "")) : (k === "all" ? "全部器械" : lbl.replace("自由重量-", ""));
    return `<button type="button" class="pill ${APP.gifPicker.eq === k ? "active" : ""}" style="padding:3px 8px; font-size:11px;" onclick="setGifPickerEq('${k}')">${shortLbl}</button>`;
  }).join("");
}

function renderGifPickerList() {
  const q = (document.getElementById("gifPickerSearch").value || "").trim().toLowerCase();
  const eq = APP.gifPicker.eq;
  const targetEx = APP.exMap[APP.gifPicker.exId];
  const seenFiles = new Set();
  const pool = [];
  APP.exercises.forEach(e => {
    if (!mediaSrc(e.media_file) || seenFiles.has(e.media_file)) return;
    if (eq !== "all" && e.equipment !== eq) return;
    if (q) {
      const hay = `${e.en_name || ""} ${e.name || ""} ${e.raw_equipment || ""} ${e.media_file}`.toLowerCase();
      const terms = q.split(/\s+/).filter(Boolean);
      if (!terms.every(t => hay.includes(t))) return;
    }
    seenFiles.add(e.media_file);
    pool.push(e);
  });

  const shown = pool.slice(0, 48);
  const grid = document.getElementById("gifPickerGrid");
  if (!shown.length) {
    grid.innerHTML = `<div style="grid-column:1/-1; padding:24px; text-align:center; color:var(--muted); font-size:12.5px;">${t(`未找到匹配的本地 GIF（共检索 ${APP.exercises.length} 条动作）。试试清空搜索词或切换为「全部器械」。`, `No local GIFs matched (${APP.exercises.length} searched). Clear search or switch to All Equipment.`)}</div>`;
    return;
  }
  grid.innerHTML = shown.map(e => {
    const isCur = targetEx && targetEx.media_file === e.media_file;
    return `
      <div class="lib-card" style="padding:9px; gap:6px; ${isCur ? "border-color:var(--emerald); background:rgba(16,185,129,0.08);" : ""}" onclick="bindGifFromPicker('${e.media_file.replace(/'/g, "\'")}', '${(e.en_name || "").replace(/'/g, "\'")}')">
        <div class="gif-viewport gif-dark" data-thumb="loading" style="min-height:115px; max-height:125px; padding:4px;">
          <img src="${mediaSrc(e.media_file)}" loading="lazy" decoding="async" onload="this.parentElement.dataset.thumb='ready'" onerror="this.hidden=true;this.parentElement.dataset.thumb='error'" alt="${e.en_name}" style="max-height:115px;" />
        </div>
        <div style="font-size:11.5px; font-weight:700; line-height:1.3;">${exName(e)}</div>
        <div style="font-size:10px; font-family:var(--mono); color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${e.en_name}">${e.en_name}</div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:4px; margin-top:auto;">
          <span class="badge">${e.raw_equipment || e.equipment}</span>
          <span class="btn btn-sm ${isCur ? "btn-emerald" : "btn-primary"}" style="padding:2px 7px; font-size:10.5px;">${isCur ? t("✓ 当前", "✓ Active") : t("选用", "Bind")}</span>
        </div>
      </div>
    `;
  }).join("");
}

async function bindGifFromPicker(mediaFile, ghEnName) {
  const exId = APP.gifPicker.exId;
  if (!exId || !APP.exMap[exId]) return;
  const updated = { ...APP.exMap[exId], media_file: mediaFile, media_match_source: `manual_pick:${ghEnName}` };
  if (APP.online) {
    try { await apiFetch(`/api/exercises/${exId}`, { method: "PUT", body: JSON.stringify(updated) }); }
    catch { APP.online = false; SyncEngine.updateStatusBadge(); }
  }
  const selectedMedia=mediaSrc(mediaFile);
  APP.exMap[exId].media_file = mediaFile;
  if(mediaFile.startsWith("motion_")) APP.exMap[exId].motion_media=selectedMedia; else delete APP.exMap[exId].motion_media;
  StandaloneStore.recordCustomExercise(APP.exMap[exId]);
  APP.exMap[exId].media_match_source = updated.media_match_source;
  APP.drawerView = "gif_dark";
  closeGifPicker();
  renderDrawerContent();
  renderLibrary();
  toast(`✅ 已将「${APP.exMap[exId].name}」重新绑定为 ${ghEnName} (${mediaFile})`);
}

async function unbindGifFromPicker() {
  const exId = APP.gifPicker.exId;
  closeGifPicker();
  if (exId) await clearExerciseMedia(exId);
}

/* =========================================================
   CRUD MODAL: ADD / EDIT / DELETE EXERCISES
   ========================================================= */
let modalSelectedDomains = new Set(["hypertrophy"]);
function renderModalDomains() {
  document.getElementById("fDomainsGroup").innerHTML = Object.entries(DOMAIN_LABELS)
    .filter(([k]) => k !== "all")
    .map(([k, lbl]) => `<button type="button" class="pill ${modalSelectedDomains.has(k) ? "active-green" : ""}" onclick="toggleModalDomain('${k}')">${lbl}</button>`).join("");
}
function toggleModalDomain(k) {
  if (modalSelectedDomains.has(k)) modalSelectedDomains.delete(k); else modalSelectedDomains.add(k);
  renderModalDomains();
}
function openExerciseModal(exId) {
  const ex = exId ? APP.exMap[exId] : null;
  document.getElementById("exModalTitle").textContent = ex ? `${t("编辑动作：","Edit Exercise: ")}${exName(ex)}` : t("新增动作至后端动作库","Add Custom Exercise");
  document.getElementById("fId").value = ex ? ex.id : "";
  document.getElementById("fName").value = ex ? ex.name : "";
  document.getElementById("fEnName").value = ex ? ex.en_name : "";
  document.getElementById("fEquip").value = ex ? ex.equipment : "dumbbell";
  document.getElementById("fPattern").value = ex ? ex.pattern : "水平推";
  document.getElementById("fCns").value = ex ? ex.cns_load : "中";
  document.getElementById("fGrip").value = ex ? ex.grip_load : "低";
  document.getElementById("fMuscles").value = ex ? ex.muscles : "";
  document.getElementById("fRx").value = ex ? ex.default_rx : "3组 × 8-10次 | 休90s";
  document.getElementById("fVbt").value = ex ? (ex.vbt_target || "") : "";
  document.getElementById("fSvgAnim").value = ex ? (ex.svg_anim || "squat") : "squat";
  document.getElementById("fScience").value = ex ? (ex.science || "") : "";
  document.getElementById("fCues").value = ex ? (ex.cues || []).join("\n") : "";
  document.getElementById("fPitfalls").value = ex ? (ex.pitfalls || []).join("\n") : "";

  const lf = ex && ex.load_formula ? ex.load_formula : { type: "rpe", label: "RPE 8" };
  if (lf.type === "pr") {
    const map = { squat_1rm: "pr_squat", deadlift_1rm: "pr_deadlift", bench_1rm: "pr_bench", ohp_1rm: "pr_ohp" };
    document.getElementById("fFormulaType").value = map[lf.base] || "rpe";
    document.getElementById("fFormulaVal").value = String(lf.pct || 0.8);
  } else if (lf.type === "bw") {
    document.getElementById("fFormulaType").value = "bw";
    document.getElementById("fFormulaVal").value = String(lf.pct || 0.25);
  } else {
    document.getElementById("fFormulaType").value = "rpe";
    document.getElementById("fFormulaVal").value = lf.label || "RPE 8";
  }
  modalSelectedDomains = new Set(ex ? (ex.domains || ["hypertrophy"]) : ["hypertrophy"]);
  renderModalDomains();
  document.getElementById("exModalBackdrop").classList.add("open");
}
function closeExerciseModal() { document.getElementById("exModalBackdrop").classList.remove("open"); }

async function submitExerciseForm(ev) {
  ev.preventDefault();
  const id = document.getElementById("fId").value.trim();
  const fType = document.getElementById("fFormulaType").value;
  const fVal = document.getElementById("fFormulaVal").value.trim();
  let load_formula = { type: "rpe", label: fVal || "RPE 8" };
  if (fType.startsWith("pr_")) {
    const baseMap = { pr_squat: "squat_1rm", pr_deadlift: "deadlift_1rm", pr_bench: "bench_1rm", pr_ohp: "ohp_1rm" };
    load_formula = { type: "pr", base: baseMap[fType], pct: parseFloat(fVal) || 0.8, round: 2.5 };
  } else if (fType === "bw") {
    load_formula = { type: "bw", pct: parseFloat(fVal) || 0.25, round: 1, unit: "kg" };
  }
  const prev = id ? APP.exMap[id] : {};
  const payload = {
    ...prev,
    id: id || undefined,
    name: document.getElementById("fName").value.trim(),
    en_name: document.getElementById("fEnName").value.trim(),
    equipment: document.getElementById("fEquip").value,
    domains: Array.from(modalSelectedDomains),
    pattern: document.getElementById("fPattern").value.trim(),
    muscles: document.getElementById("fMuscles").value.trim(),
    cns_load: document.getElementById("fCns").value,
    grip_load: document.getElementById("fGrip").value,
    cold_conflict: prev.cold_conflict || false,
    load_formula,
    vbt_target: document.getElementById("fVbt").value.trim(),
    default_rx: document.getElementById("fRx").value.trim(),
    science: document.getElementById("fScience").value.trim(),
    cues: document.getElementById("fCues").value.split("\n").map(s => s.trim()).filter(Boolean),
    pitfalls: document.getElementById("fPitfalls").value.split("\n").map(s => s.trim()).filter(Boolean),
    svg_anim: document.getElementById("fSvgAnim").value,
    video_query: document.getElementById("fEnName").value.trim() + " exercise form tutorial",
    schema_version: 2,
    muscles_v2: prev.muscles_v2 || undefined,
    specialized: prev.specialized || null,
    regression_ids: prev.regression_ids || [],
    recovery_interval_hours: prev.recovery_interval_hours || undefined
  };
  SchemaV2.ensure(payload);

  try {
    if (id) {
      const updated = (!isStandalone() && APP.online) ? await apiFetch(`/api/exercises/${id}`, { method: "PUT", body: JSON.stringify(payload) }) : payload;
      const idx = APP.exercises.findIndex(e => e.id === id);
      if (idx >= 0) APP.exercises[idx] = updated;
      if (isStandalone()) StandaloneStore.recordCustomExercise(updated);
      toast(isStandalone() ? "✅ 动作已更新（导出同步包可回传电脑）" : "✅ 动作已更新并写入 data/exercises.json");
    } else {
      const created = (!isStandalone() && APP.online) ? await apiFetch("/api/exercises", { method: "POST", body: JSON.stringify(payload) }) : { ...payload, id: "custom_" + Date.now() };
      APP.exercises.unshift(created);
      if (isStandalone()) StandaloneStore.recordCustomExercise(created);
      toast(isStandalone() ? "✅ 新动作已更新（导出同步包可回传电脑）" : "✅ 新动作已写入 data/exercises.json");
    }
    rebuildExMap();
    closeExerciseModal();
    renderAll();
    if (id && APP.currentDrawerExId === id) renderDrawerContent();
  } catch (e) { toast("❌ 保存失败: " + e.message); }
}

async function deleteExercise(exId) {
  if (!await studioConfirm(`确认永久删除「${APP.exMap[exId]?.name}」吗？`)) return;
  try {
    if (!isStandalone() && APP.online) await apiFetch(`/api/exercises/${exId}`, { method: "DELETE" });
    APP.exercises = APP.exercises.filter(e => e.id !== exId);
    if (isStandalone()) StandaloneStore.recordDeletedExercise(exId);
    rebuildExMap();
    closeDrawer();
    renderAll();
    toast("🗑️ 已删除动作");
  } catch (e) { toast("❌ 删除失败: " + e.message); }
}

/* =========================================================
   PR STUDIO, WEB AUDIO TIMER, LOGS & OBSIDIAN EXPORT
   ========================================================= */
const PR_FIELDS = [
  { key: "bw", label: "体重 (Body Weight)", label_en: "Body Weight", unit: "kg", unit_en: "kg", step: 0.5 },
  { key: "squat_1rm", label: "杠铃深蹲 1RM", label_en: "Back Squat 1RM", unit: "kg", unit_en: "kg", step: 2.5 },
  { key: "deadlift_1rm", label: "传统硬拉 1RM (助力带)", label_en: "Deadlift 1RM (Straps)", unit: "kg", unit_en: "kg", step: 2.5 },
  { key: "bench_1rm", label: "暂停平板卧推 1RM", label_en: "Pause Bench 1RM", unit: "kg", unit_en: "kg", step: 2.5 },
  { key: "ohp_1rm", label: "站姿过头推举 OHP 1RM", label_en: "Strict OHP 1RM", unit: "kg", unit_en: "kg", step: 1 },
  { key: "weighted_pullup_1rm_added", label: "负重引体 1RM 附加重", label_en: "Weighted Pull-up (+kg)", unit: "kg", unit_en: "kg", step: 2.5 },
  { key: "max_hang_20mm_pct_bw", label: "20mm 7s 极限悬垂 (%BW)", label_en: "20mm 7s Max Hang (%BW)", unit: "%BW", unit_en: "%BW", step: 5 },
  { key: "c2_2k_pace_sec", label: "C2 2km 配速 (秒/500m)", label_en: "C2 2k Pace (s/500m)", unit: "秒", unit_en: "sec", step: 1 },
  { key: "hr_max", label: "最大心率 (HRmax)", label_en: "Max Heart Rate", unit: "bpm", unit_en: "bpm", step: 1 }
];

function renderProfile() {
  const cg = ClimbGradeEngine.get(APP.profile);
  const climbBox = `
    <div class="metric-box" style="border-color:rgba(168,85,247,0.6); background:rgba(168,85,247,0.08);">
      <div class="metric-label"><span>🧗 ${t("当前攀岩等级 (联动挂板/抱石/恢复)", "Climbing Grade (Drives Hang/Climb/Curve)")}</span><span style="color:#d8b4fe;font-family:var(--mono);">${cg.cur.v} → ${cg.project.font}</span></div>
      <select onchange="onClimbGradeChange(this.value)" style="width:100%; background:var(--bg); border:1px solid rgba(168,85,247,0.6); border-radius:8px; padding:7px 10px; font-family:var(--mono); font-size:15px; font-weight:800; color:#e9d5ff;">
        ${buildClimbGradeOptionsHtml(cg.cur.font)}
      </select>
    </div>
  `;
  document.getElementById("prInputsGrid").innerHTML = climbBox + PR_FIELDS.map(f => `
    <div class="metric-box">
      <div class="metric-label"><span>${isEn() ? f.label_en : f.label}</span><span style="color:var(--cyan);font-family:var(--mono);">${isEn() ? f.unit_en : f.unit}</span></div>
      <input type="number" step="${f.step}" value="${APP.profile[f.key] ?? ""}"
        style="width:100%; background:var(--bg); border:1px solid var(--border-hi); border-radius:8px; padding:7px 10px; font-family:var(--mono); font-size:15px; font-weight:700;"
        oninput="updateProfileField('${f.key}', Number(this.value))" />
    </div>
  `).join("");
  renderBenchmarkTable();
}

function updateProfileField(key, val) {
  APP.profile[key] = val;
  renderBenchmarkTable();
  updatePlannerPrSummary();
  renderSchedule();
  renderLibrary();
}

function renderBenchmarkTable() {
  const p = APP.profile;
  if (!p.bw) return;
  const maxHangTotal = p.bw * ((p.max_hang_20mm_pct_bw || 135) / 100);
  const cg = ClimbGradeEngine.get(p);
  const rows = [
    [t(`🧗 攀岩等级联动 (${cg.cur.font}/${cg.cur.v} → ${cg.project.font})`, `🧗 Climbing Grade (${cg.cur.font}/${cg.cur.v} → ${cg.project.font})`),
     `${cg.cur.hangEdgeMm}mm @ ${Math.round(cg.cur.hangPctMvc*100)}% (${cg.cur.allowMaxHang ? cg.cur.hangSets+"×7s" : t("密度保护","Density Guard")}) · ${cg.cur.projRest}`,
     isEn() ? cg.diagEn : cg.diagZh],
    [t(`📊 Lattice ${cg.project.font} 相对力量基准对比`, `📊 Lattice ${cg.project.font} Relative Benchmarks`),
     `${t("指力","Hang")} ${cg.userHangPct}% / ${cg.project.benchHangPct}%BW · ${t("引体","Pull")} +${cg.userPullPct}% / +${cg.project.benchPullPct}%BW`,
     `${t("滑轮负荷系数","Pulley Mult")} ${cg.cur.pulleyMult}× · ${t("恢复τ","Tau")} ${cg.cur.pulleyTauMult}×`],
    [t("VBT 深蹲工作组 (87.5% 1RM)", "VBT Squat Working Set (87.5% 1RM)"), `${roundTo(p.squat_1rm * 0.875, 2.5)} kg`, "MV 0.30-0.50 m/s"],
    [t("VBT 硬拉工作组 (87% · 强制助力带)", "VBT Deadlift (87% · Straps Req.)"), `${roundTo(p.deadlift_1rm * 0.87, 2.5)} kg`, "MV 0.30-0.50 m/s"],
    [t("VBT 暂停卧推 (80% 1RM)", "VBT Pause Bench (80% 1RM)"), `${roundTo(p.bench_1rm * 0.80, 2.5)} kg`, t("底端触胸停顿1秒", "1.0s chest pause")],
    [t("VBT 站姿 OHP (82.5% 1RM)", "VBT Strict OHP (82.5% 1RM)"), `${roundTo(p.ohp_1rm * 0.825, 2.5)} kg`, "MV 0.30-0.50 m/s"],
    [t("ATG 分腿蹲 / Trap-3 / 外旋标准", "ATG Split / Trap-3 / Ext. Rot"), `${roundTo(p.bw * 0.25, 1)} / ${roundTo(p.bw * 0.10, 1)} / ${roundTo(p.bw * 0.08, 1)} kg`, "25% / 10% / 8% BW"],
    [t("20mm 40%踩地 / 90%极限悬垂", "20mm 40% Density / 90% Max Hang"), `${t("约","~")}${Math.round(maxHangTotal * 0.40)}kg / ${roundTo(maxHangTotal * 0.90 - p.bw, 1) >= 0 ? "+" : ""}${roundTo(maxHangTotal * 0.90 - p.bw, 1)}kg`, "10s×10 / 7s×4-5"],
    [t("Zone 2 心率 / C2 Z4 配速", "Zone 2 HR / C2 Z4 Pace"), `${Math.round((p.hr_max || 187) * 0.65)}–${Math.round((p.hr_max || 187) * 0.72)} bpm · Z4 ${formatPace((p.c2_2k_pace_sec || 120) + 6)}`, t("严守 Z2 与 Z4/5 错日", "Keep Z2 & Z4/5 on separate days")]
  ];
  document.getElementById("benchmarkTable").innerHTML = `
    <thead><tr><th>${t("指标与项目","Metric / Benchmark")}</th><th>${t("实时联动目标","Live Target")}</th><th>${t("标准与诊断","Standard / Diagnosis")}</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${r[0]}</td><td class="num">${r[1]}</td><td style="color:var(--muted); white-space:normal;">${r[2]}</td></tr>`).join("")}</tbody>
  `;
}

async function saveProfile(silent = false) {
  if (isStandalone()) {
    StandaloneStore.write("profile", APP.profile);
    if (!silent) toast(t("✅ PR 与攀岩等级已更新（导出同步包即可回传电脑）", "✅ PR updated (export sync JSON to merge to PC)"));
    return;
  }
  try {
    await apiFetch("/api/profile", { method: "PUT", body: JSON.stringify(APP.profile) });
    APP.online = true;
    SyncEngine.updateStatusBadge();
    if (!silent) toast(t("✅ PR 与攀岩等级基准已保存至 data/profile.json", "✅ PR & Climbing Grade saved to data/profile.json"));
  } catch {
    APP.online = false;
    SyncEngine.queueProfile(APP.profile);
    if (!silent) toast(t("📦 离线已暂存 PR 修改，连回电脑后自动同步！", "📦 Saved offline — will auto-sync on Wi-Fi"));
  }
}

// Web Audio Timer
let TM = { running: false, phase: "work", rem: 45, round: 1, totalRounds: 3, work: 45, rest: 105, interval: null, label: "自定义" };
let soundMode = studioStart.sound || 'timer';
let trainingAudio;
function beep(freq = 880, dur = 0.16, interaction = false) {
  if (soundMode === 'mute' || (interaction && soundMode !== 'all')) return;
  try {
    trainingAudio ||= new (window.AudioContext || window.webkitAudioContext)();
    const ctx = trainingAudio;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime, osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(interaction ? 0.05 : 0.11, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(now); osc.stop(now + dur);
  } catch {}
}
function chooseTrainingSound(mode) {
  soundMode = mode;
  parent.postMessage({type:'motion-sound',mode}, '*');
  beep(740, 0.12);
}
function formatClock(sec) { return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`; }
function updateTimerUI() {
  const phaseLength = TM.phase === "work" ? TM.work : TM.rest;
  const progress = document.getElementById("tmProgress");
  progress.max = Math.max(1, phaseLength);
  progress.value = Math.max(0, phaseLength - TM.rem);
  document.getElementById("tmDisplay").textContent = formatClock(TM.rem);
  document.getElementById("tmRoundInfo").textContent = `${TM.label} · 第 ${TM.round} / ${TM.totalRounds} 轮`;
  const ph = document.getElementById("tmPhase");
  const complete = !TM.running && TM.rem === 0 && TM.round === TM.totalRounds;
  if (complete) { ph.textContent = t("全部完成", "Session complete"); ph.style.color = "var(--cyan)"; }
  else if (!TM.running && TM.rem === TM.work && TM.round === 1 && TM.phase === "work") { ph.textContent = "准备就绪"; ph.style.color = "var(--cyan)"; }
  else if (TM.phase === "work") { ph.textContent = "🔥 WORK / 发力执行"; ph.style.color = "var(--emerald)"; }
  else { ph.textContent = "🌬️ REST / 组间恢复"; ph.style.color = "var(--amber)"; }

  const dock = document.getElementById("dockTimerBar");
  if (dock) {
    document.getElementById("dockTmClock").textContent = formatClock(TM.rem);
    document.getElementById("dockTmLabel").textContent = `${TM.label} · 第 ${TM.round}/${TM.totalRounds} 轮`;
    const dPh = document.getElementById("dockTmPhase");
    dPh.textContent = complete ? t("全部完成", "Session complete") : TM.phase === "work" ? "🔥 WORK / 发力" : "🌬️ REST / 休息";
    dPh.style.color = complete ? "var(--cyan)" : TM.phase === "work" ? "var(--emerald)" : "var(--amber)";
    const dBtn = document.getElementById("dockTmToggleBtn");
    if (dBtn) dBtn.textContent = TM.running ? "⏸" : "▶";
    if (TM.running) dock.classList.add("open");
  }
}
function loadTimerPreset(work, rest, rounds, label) {
  pauseTimer();
  document.getElementById("tmWork").value = work;
  document.getElementById("tmRest").value = rest;
  document.getElementById("tmRounds").value = rounds;
  TM = { running: false, phase: "work", rem: work, round: 1, totalRounds: rounds, work, rest, interval: null, label };
  updateTimerUI();
}
function quickLaunchTimer(exId) {
  const ex = APP.exMap[exId];
  if (!ex || !ex.timer) return;
  closeDrawer();
  loadTimerPreset(ex.timer.work, ex.timer.rest, ex.timer.rounds, ex.timer.label || ex.name);
  if (APP.pocketMode) {
    startTimer();
    toast(`⏱️ 已启动悬浮计时：${ex.timer.label}`);
  } else {
    switchTab("tools");
    toast(`⏱️ 已载入：${ex.timer.label}`);
  }
}
function startTimer() {
  if (TM.running) return;
  if (TM.rem === 0) resetTimer();
  if (TM.rem === TM.work && TM.round === 1 && TM.phase === "work") {
    TM.work = Math.max(1, Number(document.getElementById("tmWork").value) || 45);
    TM.rest = Math.max(0, Number(document.getElementById("tmRest").value || 60));
    TM.totalRounds = Math.max(1, Number(document.getElementById("tmRounds").value) || 3);
    TM.rem = TM.work;
  }
  TM.running = true; beep(880, 0.18); updateTimerUI();
  TM.interval = setInterval(() => {
    TM.rem--;
    if (TM.rem <= 3 && TM.rem > 0) beep(520, 0.09);
    if (TM.rem <= 0) {
      if (TM.phase === "work") {
        if (TM.round >= TM.totalRounds) {
          beep(1046, 0.4); pauseTimer(); updateTimerUI();
          return;
        }
        if (TM.rest > 0) { TM.phase = "rest"; TM.rem = TM.rest; beep(440, 0.25); }
        else { TM.round++; TM.rem = TM.work; beep(880, 0.2); }
      } else { TM.phase = "work"; TM.round++; TM.rem = TM.work; beep(960, 0.25); }
    }
    updateTimerUI();
  }, 1000);
}
function pauseTimer() { TM.running = false; if (TM.interval) clearInterval(TM.interval); TM.interval = null; }
function resetTimer() {
  pauseTimer();
  TM.work = Math.max(1, Number(document.getElementById("tmWork").value) || 45);
  TM.rest = Math.max(0, Number(document.getElementById("tmRest").value || 60));
  TM.totalRounds = Math.max(1, Number(document.getElementById("tmRounds").value) || 3);
  TM.phase = "work"; TM.round = 1; TM.rem = TM.work; updateTimerUI();
}

async function deleteLog(logId) {
  const ob = SyncEngine.loadOutbox();
  if (ob.logs.some(l => l.log_id === logId)) {
    ob.logs = ob.logs.filter(l => l.log_id !== logId);
    SyncEngine.saveOutbox(ob);
  }
  if (APP.online) {
    try { await apiFetch(`/api/logs/${logId}`, { method: "DELETE" }); }
    catch { APP.online = false; SyncEngine.updateStatusBadge(); }
  }
  APP.logs = APP.logs.filter(l => l.log_id !== logId);
  if (isStandalone()) StandaloneStore.write("logs", APP.logs);
  renderLogs();
  if (APP.analyticsSub === "executed") renderExecutedAnalytics();
}

function renderLogs() {
  const el = document.getElementById("logsContainer");
  if (!APP.logs.length) {
    el.innerHTML = `<div style="color:var(--muted); font-size:13px; padding:12px;">暂无历史日志。在周课表勾选完成项并点「${t("💾 结算本日","💾 Log Day")}」即可入库驱动多维统计。</div>`;
    return;
  }
  el.innerHTML = APP.logs.map(l => `
    <div class="ex-row">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <strong style="font-size:12px;">${l.date || l.saved_at || ""} · ${l.mode} ${l.is_demo ? '<span class="badge" style="color:#fde68a;">演示</span>' : ""}</strong>
        <div style="display:flex; gap:6px; align-items:center;">
          <span class="badge">${(l.readiness || "green").toUpperCase()}</span>
          <button class="btn btn-sm" onclick="deleteLog('${l.log_id}')">✕</button>
        </div>
      </div>
      <div style="font-size:11px; color:var(--muted); font-family:var(--mono); margin-top:3px;">
        ${t("达成","Done")} ${l.completed_count || 0}/${l.planned_count || l.completed_count || 0} · Foster ${l.srpe_load || 0} sRPE · ${t("RTS中枢","RTS CS")} ${l.rts_central ?? '-'} · ${t("吨位","Vol")} ${(l.tonnage_kg || 0).toLocaleString()}kg · ${t("滑轮","Pulley")} ${l.auto?.pulley ?? 0}/10
      </div>
      ${(l.entries || []).some(e => Array.isArray(e.sets_data) && e.sets_data.length) ? `
        <div style="font-size:10.5px; color:#a7f3d0; font-family:var(--mono); margin-top:4px; line-height:1.5;">
          ${l.entries.filter(e => Array.isArray(e.sets_data) && e.sets_data.length).slice(0, 4).map(e =>
            `${exName(APP.exMap[e.ex_id]) || e.name}: ` + e.sets_data.filter(s => s.done).map(s => `${s.weight > 0 ? s.weight + "×" : ""}${s.reps}${s.mv ? "@" + s.mv : ""}`).join(" / ")
          ).join(" ｜ ")}
        </div>` : ""}
      ${l.note ? `<div style="font-size:12px; color:var(--cyan); margin-top:4px;">📝 ${l.note}</div>` : ""}
    </div>
  `).join("");
}

function exportObsidianMD() {
  const meso = APP.mesocycle;
  const wk = meso.weeks[APP.activeWeekIdx];
  const audit = auditWeek(wk);
  const p = APP.profile;

  const effEnd = meso.effective_end_date || meso.end_date;
  let md = `---\ntags: [training, hybrid-athlete, mesocycle, vbt, climbing, atg]\nmesocycle: "${meso.name}"\nperiod: "${meso.start_date} to ${effEnd}"\nweek: "W${wk.week_num} (${wk.ab})"\nphase: "${wk.phase_name}"\nrts_central: ${audit.rtsCentral}\nrts_peripheral: ${audit.rtsPeripheral}\nest_srpe: ${audit.estSrpe}\nbone_lower: ${audit.boneLowerContacts}\nbone_upper: ${audit.boneUpperContacts}\nbw_kg: ${p.bw}\n---\n\n`;
  md += `# 🎯 ${meso.name} — W${wk.week_num} (${wk.ab}周 · ${wk.phase_name})\n\n`;
  md += `> **周期区间**：${meso.start_date} → ${effEnd} | **本周**：${wk.start_date} – ${wk.end_date}\n`;
  md += `> **1–10 配额**：${DOMAIN_META.map(d => `${d.key.toUpperCase()} ${meso.priorities[d.key]}/10`).join(" · ")}\n`;
  md += `> **本周量化审计**：RTS 中枢 ${audit.rtsCentral} / 外周 ${audit.rtsPeripheral} · 预估 ${audit.estSrpe} sRPE | 胸${audit.muscles.chest} / 背${audit.muscles.back} / 肩${audit.muscles.shoulder} / 腿${Math.round(audit.muscles.quads + audit.muscles.post)} 组 | 骨冲击 下肢${audit.boneLowerContacts}次 / 上肢${audit.boneUpperContacts}次 | Z2 ${audit.z2Min}m / Z4-5 ${audit.hiMin}m\n\n---\n\n`;

  wk.days.forEach((d, dIdx) => {
    md += `## ${d.day} (${addDays(wk.start_date, dIdx)})：${d.title} \`${d.tag}\`\n> **恢复协议**：${d.recovery}\n`;
    if (d.dis_banner) md += `> **动态调课提示**：${d.dis_banner}\n`;
    md += `\n`;
    d.items.forEach(it => {
      const ex = APP.exMap[it.ex_id];
      if (!ex) return;
      md += `- [ ] **${ex.name}** (${ex.en_name})：${it.sets} 组 × ${it.reps} | 🎯 **${calcTargetLoad(ex, it.load_delta || 0)}**${it.note ? ` — *${it.note}*` : ""}\n`;
    });
    md += `\n`;
  });

  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `APEX_W${wk.week_num}_${wk.ab}_${wk.start_date}.md`;
  a.click();
  toast("📝 已导出本周 Obsidian Markdown 文件");
}

/* =========================================================
   NAVIGATION & ORCHESTRATOR
   ========================================================= */
function switchTab(tab) {
  const premium=studioStart.tier==='premium';
  document.documentElement.classList.toggle('premium-member',premium);
  document.documentElement.classList.toggle('basic-member',!premium);
  for(const panel of document.querySelectorAll('.member-lock')){
    const planner=panel.parentElement.id==='tab-planner';
    panel.querySelector('h3').textContent=planner?t('自动排课 · 高级会员','Automatic scheduling · Premium'):t('训练负荷分析 · 高级会员','Training load analytics · Premium');
    panel.querySelector('p').textContent=studioStart.offline?t('在在线手记中订阅后，可重新下载高级版离线包。','Activate Premium online and download a new offline copy.'):planner?t('升级后可按可用日生成计划。下方可继续手动排课。','Generate a plan from your available days, or schedule manually below.'):t('查看全周期负荷和已完成训练的趋势。','Explore load across your cycle and trends in completed sessions.');
    const action=panel.querySelector('button');action.hidden=studioStart.offline;action.textContent=t('查看会员方案','View memberships');
  }
  const names = ["schedule", "planner", "recovery", "analytics", "library", "tools"];
  names.forEach(t => { document.getElementById("tab-" + t).style.display = t === tab ? "block" : "none"; });
  document.querySelectorAll(".nav-btn").forEach((b, idx) => b.classList.toggle("active", names[idx] === tab));
  document.querySelectorAll(".mb-nav-btn").forEach(b => b.classList.toggle("active", b.getAttribute("data-tab") === tab));
  if (tab === "planner") {
    const manual = document.getElementById("manualPlanner");
    if (!manual.dataset.initialized) {
      manual.open = !premium;
      manual.dataset.initialized = "true";
    }
    renderPlanner();
    FocusPlan.render();
  }
  if(tab === "recovery") document.getElementById("recoveryJournalLink").hidden = studioStart.offline;
  if (tab === "recovery") setTimeout(() => renderRecoveryDashboard(), 25);
  if (tab === "analytics" && studioStart.tier==="premium") setTimeout(() => renderAnalytics(), 30);
  if (tab === "tools") {
    document.getElementById("trainingSound").value = soundMode;
    renderProfile();
  }
}


/* =========================================================
   FULL-STACK BILINGUAL DOM + CANVAS + TOAST ENGINE (v5.7 — ZERO LEFTOVER CHINESE IN EN MODE)
   ========================================================= */
const I18N_EXACT = {"训练提示音":"Training sounds","仅计时":"Timer only","计时与完成组":"Timer and completed sets","静音":"Muted","调整今日恢复状态": "Adjust today’s readiness", "专项弱点评估与练习": "Targeted weakness training", "手动编排训练周期": "Build a cycle manually", "曲线设置": "Chart settings", "数据操作": "Data options", "计划负荷": "Planned load", "训练实绩": "Training results", "动作库设置": "Library settings", "搜索动作、肌群或器械": "Search exercises, muscles or equipment", "间歇计时器": "Interval timer", "间歇与预设": "Intervals and presets", "训练历史": "Training history", "导入与导出": "Import and export","查看我的恢复记录":"My recovery log","按可用日自动排课":"Plan around available days","力量":"Strength","攀岩":"Climbing","有氧":"Cardio","生成周草案":"Build weekly draft","检查并激活":"Review and activate","选择训练目标":"Training goal","切换训练周":"Change training week","课表操作":"Schedule actions","筛选动作":"Filters","动作教学":"Exercise guide","个人纪录与训练基准":"Personal records & baselines","恢复曲线 · 模型估算":"Recovery curves · Model estimates","训练工作台 · APEX v7":"Training studio · APEX v7","体能手记":"Motion Journal","连接本地后端...":"Connecting to local backend...","📱 随身模式":"📱 Pocket Mode","🖥️ 完整桌面":"🖥️ Full Desktop","切换手机/随身极简模式与完整桌面模式":"Toggle Pocket Focus Mode / Full Desktop Mode","点击查看 iPhone 局域网直连地址与离线同步队列":"Click for iPhone LAN URL & offline sync queue","📅 动态周课表":"📅 Weekly Plan","🎯 周期与排班规划":"🎯 Meso & Planner","📈 恢复曲线看板":"📈 Recovery Curve","📊 科学负荷统计":"📊 Analytics","⚡ PR · 计时 · 日志":"⚡ PR · Timer · Logs","课表":"Plan","排班":"Meso","恢复":"Recov","统计":"Stats","动作":"Lib","PR/计":"PR","PRO v7.0 · 全功能单文件离线OS (内置1346动作库 · GLB可选内嵌 · 勾选式双向回传)":"PRO v5.7 · Full Bilingual (ZH/EN) + 3D Offline Weekly Pack","🎛️ 当前激活周期课表":"🎛️ Active Mesocycle Schedule","✈️ 旅游 / 🤒 生病动态调课":"✈️ Travel / 🤒 Sick Adjust","🎯 调整周几练啥 / 1–10配额":"🎯 Edit Schedule & Quotas","📦 本周离线HTML (含GIF)":"📦 Export Offline HTML","📥 导入手机回传":"📥 Import Mobile Log","📝 Obsidian (.md)":"📝 Obsidian (.md)","📝 导出本周 .md":"📝 Export Week .md","周期时间窗":"Mesocycle Window","HRV / WHOOP 恢复状态":"HRV / WHOOP Readiness","Enode Pro 热身首动速度":"Enode Pro Warmup Velocity","手指 A2/A4 滑轮晨僵 (0-10)":"Finger A2/A4 Pulley Stiffness (0-10)","髌腱 / 膝前痛感评分 (0-10)":"Patellar / Knee Pain Score (0-10)","绿灯":"Green","黄灯":"Yellow","红灯":"Red","🟢 绿灯":"🟢 Green","🟡 黄灯":"🟡 Yellow","🔴 红灯":"🔴 Red","正常":"Normal","掉 >0.06m/s":"Drop >0.06m/s","掉 >20%":"Drop >20%","📊 本周 RTS 应力指数 & 预估 sRPE 负荷监控":"📊 Weekly RTS Stress & Est. Foster sRPE Monitor","查看完整 RTS / EWMA 统计图表 →":"View Full RTS / EWMA Analytics →","PR与生理基准":"PR & Baseline","发展侧重与配额":"Focus & Quotas","每周7天排班":"7-Day Schedule","冲突溯源与一键优化":"Audit & Optimize","🚀 生成并激活本周期":"🚀 Generate & Activate Cycle","⚡ 步骤 1：确认运动员 PR 与生理基准 (实时驱动工作重量与 RTS 应力)":"⚡ Step 1: Athlete PRs, Climbing Grade & Baseline (Drives Loads & RTS)","⚡ 步骤 1：确认运动员 PR、攀岩等级与生理基准 (实时驱动工作重量与滑轮负荷)":"⚡ Step 1: Athlete PRs, Climbing Grade & Baseline (Drives Loads & Pulleys)","💾 保存训练基准":"💾 Save to profile.json","💾 保存基准至训练档案":"💾 Save Baseline to profile.json","折叠":"Collapse","展开修改 PR":"Expand PRs","🎯 步骤 2：周期时间窗与七大体系发展侧重 (1 = 最低维持 MV · 10 = 最高冲刺 MRV)":"🎯 Step 2: Mesocycle Dates & 7-Domain Quotas (1=MV · 10=MRV)","⚖️ 锁定主项自动配平预算":"⚖️ Auto-Balance Budget","周期名称":"Mesocycle Name","开始日期 (X日 · 建议周一)":"Start Date (Mon rec.)","结束日期 (Y日)":"End Date","恢复槽位上限 (同步调整中枢安全线)":"Recovery Budget Cap (Syncs CNS Limit)","保守恢复 (32分 · RTS安全线 ≤21)":"Conservative (32 pts · RTS ≤21)","标准混合运动员 (38分 · RTS安全线 ≤25)":"Standard Hybrid (38 pts · RTS ≤25)","职业级恢复槽位 (44分 · RTS安全线 ≤29)":"High-Capacity (44 pts · RTS ≤29)","末周自动减载 (Deload)":"Auto Final-Week Deload","✅ 开启（末周自动 50% 减载）":"✅ Enabled (50% Final Deload Week)","❌ 关闭（全程负荷周）":"❌ Disabled (All Loading Weeks)","一键切换发展侧重预设（其余体系不低于维持底线 1）：":"Quick Focus Presets (non-focus domains stay ≥ MV 1):","📡 侧重 VBT 绝对力量":"📡 Focus: VBT Strength","🦍 侧重纯增肌 (含微量给药)":"🦍 Focus: Hypertrophy","🛡️ 侧重 ATG + 肌腱修复":"🛡️ Focus: ATG & Tendon","❤️ 侧重混合心肺 (Z2/4/5)":"❤️ Focus: Cardio Z2/4/5","🧠 系统恢复预算消耗 (Systemic Budget)":"🧠 Systemic Recovery Budget","✈️ 旅游 / 🤒 生病中断与后续周期动态重排 (支持多段事件 · 自动计算重启阶梯)":"✈️ Travel / 🤒 Illness Interruptions & Dynamic Re-Ramp","＋ 添加旅游 / 生病中断事件":"+ Add Travel / Illness Event","🧱 步骤 3：每周 7 天「先选大框架 → 再填小类」排班蓝图":"🧱 Step 3: 7-Day Composable Weekly Blueprint (Macro → Sub-Modules)","每天只需两步：":"Two simple steps per day:","① 点选大框架":"① Pick Macro Category","（力量 / 攀岩 / 心肺 / ATG·肌腱 / 灵活·休息）→":"(Strength / Climb / Cardio / ATG / Mobility) →","② 在展开的小类托盘里直接勾选或取消":"② Toggle Sub-Modules in the Tray","，支持跨大框架任意叠加（如「上肢推 + Zone 4 划船 + 髌腱等长」）。系统自动按生物力学最优顺序排课并实时做 6 维冲突审计。":". Stack modules freely across categories; auto-ordered biomechanically with live 6-axis conflict auditing.","🩺 步骤 4：排班实时体检、冲突精确溯源与智能优化":"🩺 Step 4: Live 6-Axis Audit, Root-Cause Trace & Auto-Optimizer","🛠️ 一键智能优化排班与配额":"🛠️ Auto-Optimize Schedule & Quotas","🚀 确认无冲突，生成并激活周期":"🚀 Confirm & Activate Mesocycle","🧬 全周纵向部位容量与结构均衡体检 (负荷周 A/B 均值 · 对比 MV/MEV/MAV/MRV)":"🧬 Weekly Muscle Volume & Structural Balance Audit (A/B Avg vs MV–MRV)","📈 7天 168h 多组织动态恢复曲线 (Banister 超量恢复 + EIMD延迟谷 + Magnusson 滑轮胶原模型)":"📈 7-Day 168h Multi-Tissue Recovery Curve (Banister + EIMD + Magnusson)","🔍 打开完整恢复曲线 Dashboard →":"🔍 Open Full Recovery Dashboard →","🌊 全周期自动波浪负荷预览 (点击任意周直接激活跳转)":"🌊 Mesocycle Undulating Wave Preview (Click any week to jump)","📈 6维多组织生理恢复曲线控制台 (Multi-Compartment Recovery Dashboard)":"📈 6-Compartment Multi-Tissue Recovery Dashboard","🛠️ 当前排班草稿":"🛠️ Draft Plan","📅 已激活周期":"📅 Active Cycle","A周 (深蹲/卧推/Z4)":"Week A (Squat/Bench/Z4)","B周 (硬拉/OHP/Z5)":"Week B (Deadlift/OHP/Z5)","🫀 叠加实时 HRV/滑轮状态":"🫀 Overlay Live HRV/Pulley","← 返回排班微调":"← Back to Planner","🌊 168小时周期稳态恢复曲线 (周一 00:00 → 周日 24:00 · 自动衔接周日→周一残留疲劳)":"🌊 168h Steady-State Recovery Curves (Mon 00:00 → Sun 24:00, wrap-around fatigue)","■ >100% 超量恢复":"■ >100% Supercomp.","■ 80–100% 满血峰值":"■ 80–100% Peak Ready","■ 65–80% 疲劳警戒":"■ 65–80% Caution","■ <65% 碰撞红区":"■ <65% Collision Red","生理模型：双指数延迟谷脉冲响应 (Acute + EIMD/DOMS 延迟谷 + Magnusson 滑轮双相胶原周转 + Banister 超量恢复波) × 恢复手段 τ 加速矩阵 − 力量日冰浴/Cryo 适应钝化惩罚。":"Physiological Model: Dual-exponential delayed-trough impulse response (Acute + EIMD/DOMS + Magnusson biphasic tendon collagen + Banister supercompensation) × Modality τ boost − Cold blunting penalty on strength days.","🗓️ 7天 × 6大系统「战前准备度」热力矩阵":"🗓️ 7-Day × 6-System Pre-Session Readiness Matrix","每次开练前各组织的估算准备度 %":"Estimated pre-session readiness % before each workout","🔋 恢复手段 ROI 提速审计 & 冲突诊断":"🔋 Recovery Modality ROI & Timing Audit","量化桑拿/BEMER/漂浮/Compex/NSDR 的模型估算收益":"Quantifies recovery speed boosts from Sauna/BEMER/Float/Compex/NSDR","📐 计划周期多维审计 (RTS Stress + RP 地标)":"📐 Planned Cycle Audit (RTS + RP Landmarks)","🔥 已训练实战统计 (Foster sRPE + EWMA ACWR + VBT)":"🔥 Executed Training Stats (sRPE + EWMA ACWR + VBT)","🕸️ 七大体系配额 vs 最低维持底线雷达":"🕸️ 7-Domain Quota vs MV Floor Radar","青色=当前配额 · 绿虚线=最低维持底线":"Cyan = Current Quota · Green Dash = MV Floor","🧠 各周 RTS 中枢应力 (CS) vs 外周肌肥大应力 (PS)":"🧠 Weekly RTS Central (CS) vs Peripheral (PS) Stress","基于 %1RM · RPE · VBT 掉速非线性惩罚精确计算":"Computed from %1RM · RPE · Nonlinear VBT Velocity-Loss Penalty","RTS 公式：Central = f(%1RM^2.2) × σ(RPE) × VL_Penalty(掉速>15%非线性放大) | Peripheral = σ(RPE) × 容量系数":"RTS Formula: Central = f(%1RM^2.2) × σ(RPE) × VL_Penalty (>15% VL nonlinear) | Peripheral = σ(RPE) × Volume Factor","💪 各部位周有效容量 vs RP Hypertrophy 地标 (MV / MEV / MAV / MRV)":"💪 Weekly Muscle Volume vs RP Hypertrophy Landmarks (MV / MEV / MAV / MRV)","📋 全周期分周部位容量、RTS 应力、预估 sRPE、骨冲击与心肺分布总表":"📋 Full Mesocycle Weekly Volume, RTS, Est. sRPE, Bone & Cardio Matrix","🏆 已执行训练核心指标看板 (Foster sRPE · Unified EWMA ACWR · RTS)":"🏆 Executed Training KPI Dashboard (Foster sRPE · EWMA ACWR · RTS)","统一口径：日综合负荷 = Foster sRPE (整体RPE × 有效时长分钟 × 岩壁地形系数) | ATL = 7日EWMA (λ=0.25) | CTL = 28日EWMA (λ=0.069) | ACWR = ATL / CTL | TSB = CTL − ATL":"Unified Load: Daily = Foster sRPE (RPE × min × Wall Terrain Mult) | ATL = 7d EWMA (λ=0.25) | CTL = 28d EWMA (λ=0.069) | ACWR = ATL / CTL | TSB = CTL − ATL","📈 28 日 Foster sRPE 与统一 EWMA 急慢性负荷 (ATL / CTL)":"📈 28-Day Foster sRPE & EWMA Acute/Chronic Load (ATL / CTL)","柱=日sRPE · 蓝=7日ATL · 绿=28日CTL":"Bar = Daily sRPE · Blue = 7d ATL · Green = 28d CTL","📡 Enode Pro VBT 速度-负荷 & 预估 e1RM 趋势":"📡 Enode Pro VBT Velocity-Load & Est. e1RM Trend","标准杠铃背蹲":"Barbell Back Squat","传统杠铃硬拉":"Conventional Barbell Deadlift","暂停平板卧推":"Paused Flat Bench Press","站姿过头推举 OHP":"Strict Standing OHP","负重引体向上":"Weighted Pull-Up","🎯 实际完成肌群组数 vs 周期计划目标 (Adherence)":"🎯 Completed Muscle Sets vs Planned Target (Adherence)","❤️ 心肺极化分布 (Zone 2 vs Zone 4/5 黄金80/20校验)":"❤️ Polarized Cardio Split (Zone 2 vs Zone 4/5 80/20 Check)","🗓️ 近 12 周训练一致性与 sRPE 负荷热力图":"🗓️ 12-Week Training Consistency & sRPE Heatmap","颜色越深=当日sRPE负荷越高":"Brighter = Higher Daily sRPE Load","🧗 攀岩地形加权负荷与手指滑轮风险监控":"🧗 Climbing Terrain-Weighted Load & Pulley Risk Monitor","📚 多维全系动作库 (1,346 个内置动作)":"📚 Multi-Domain Exercise Library (data/exercises.json)","➕ 新增自定义动作":"+ Add Custom Exercise","按器械分类 (Equipment)":"Filter by Equipment","按训练体系分类 (Domain)":"Filter by Training Domain","动作库层级 (Core vs 1,300+ 扩展动图库)":"Library Tier (Core vs 1,300+ Extended GIFs)","点击任意动作打开 Three.js 360° 3D 肌肉人偶 / 暗夜融合 GIF":"Click any exercise for 360° 3D Mannequin or Dark-Blended GIF","⚡ 运动员 PR 与生理基准编辑器 (修改后全周期与动作库实时联动)":"⚡ Athlete PRs, Climbing Grade & Physiological Baseline Editor","⏱️ Web Audio 专项间歇计时器 (离线蜂鸣)":"⏱️ Web Audio Interval Timer (Offline Beeps)","髌腱等长 45s/105s":"Patellar Iso 45s/105s","40%悬垂 10s/50s×10":"40% Hang 10s/50s×10","极限悬垂 7s/3m":"Max Hang 7s/3m","工作(秒)":"Work (s)","休息(秒)":"Rest (s)","轮数":"Rounds","准备就绪":"Ready","▶ 开始 / 继续":"▶ Start / Resume","⏸ 暂停":"⏸ Pause","↺ 重置":"↺ Reset","📒 训练历史明细日志 (data/logs.json)":"📒 Training History Logs (data/logs.json)","逐组实测录入 (自动计算吨位 / e1RM / VBT / RTS)":"Per-Set Logger (Auto Tonnage / e1RM / VBT / RTS)","组":"Set","完成":"Done","负重(kg)":"Load(kg)","次/秒":"Reps/s","操作":"Act","＋ 加一组 (复制上一组)":"+ Add Set (Copy Last)","⚡ 全部标记完成":"⚡ Mark All Done","* 系统自动逐组累加吨位与 RTS 应力，无需手算均值":"* Auto-sums tonnage & per-set RTS stress — no manual averages needed","有氧 / 爬墙时长 (分钟，非有氧填0)":"Cardio / Climbing Duration (min, 0 if none)","攀岩完攀最高难度 / 本项备注":"Top Send Grade / Exercise Note","如 f6c 3把完攀 / 左脚略滑":"e.g. f6c sent in 3 tries / slippery foothold","取消":"Cancel","✅ 保存全部组数并双端同步":"✅ Save All Sets & Sync","💾 结算本日训练 (Foster sRPE & RTS)":"💾 Log Day Session (Foster sRPE & RTS)","当日整体 Session RPE (1–10 · Foster模型)":"Overall Session RPE (1–10 · Foster)","当日有效训练时长 (分钟)":"Effective Duration (min)","🧗 抱石岩壁地形系数 (精准加权背部/滑轮)":"🧗 Bouldering Wall Terrain Multiplier","平衡板 / 脚法主导 (0.65× 负荷)":"Slab / Footwork (0.65× Load)","垂直板 / 混合技术 (1.00× 标准)":"Vertical / Mixed (1.00× Standard)","大仰角 / 屋檐 / 小扣点 (1.40× 高载)":"Overhang / Roof / Crimps (1.40× High)","WHOOP 当日 Strain (可选, 0–21)":"WHOOP Daily Strain (optional, 0–21)","如 14.6":"e.g. 14.6","实时计算当日 Foster sRPE 综合负荷：":"Live Daily Foster sRPE Load:","训练备注（VBT手感 / 岩馆线路 / 恢复状态）":"Session Notes (VBT feel / boulders / recovery)","可选备注...":"Optional notes...","✅ 写入日志并更新 ACWR 曲线":"✅ Save Log & Update ACWR","新增动作至后端动作库":"Add Custom Exercise to Library","中文名称 *":"Chinese Name *","英文名称 *":"English Name *","如：单臂壶铃推举":"e.g. Single-Arm KB Press","器械分类 *":"Equipment *","自由重量-杠铃":"Barbell","自由重量-哑铃/壶铃":"Dumbbell / KB","绳索":"Cable","固定器械":"Machine","自重":"Bodyweight","专项器械":"Specialty","动作模式":"Movement Pattern","CNS 消耗":"CNS Load","握力负担":"Grip Load","高":"High","中":"Med","低":"Low","强制助力带":"Straps Req.","目标肌群/组织":"Target Muscles / Tissues","股四头肌 / 髌腱...":"Quads / Patellar Tendon...","默认处方":"Default Prescription","配重联动公式":"PR Load Formula","固定文字/RPE":"Fixed Text / RPE","深蹲 1RM 百分比":"% of Squat 1RM","硬拉 1RM 百分比":"% of Deadlift 1RM","卧推 1RM 百分比":"% of Bench 1RM","OHP 1RM 百分比":"% of OHP 1RM","体重 (BW) 百分比 (如 ATG)":"% of Body Weight (e.g. ATG)","百分比(如 0.80) 或 RPE说明":"Decimal % (e.g. 0.80) or RPE text","内置 60fps 力学引擎模板":"3D Mannequin Rig Template","3D 动作驱动模板 (3D Rig)":"3D Mannequin Rig Template","深蹲 (Squat)":"Squat","硬拉/铰链 (Deadlift)":"Deadlift / Hinge","卧推/夹胸 (Bench)":"Bench / Fly","过头推/侧平举 (OHP)":"OHP / Lateral Raise","引体/下拉 (Pull-up)":"Pull-Up / Pulldown","划船 (Row)":"Row","髌腱等长 60-70°":"Patellar Iso 60–70°","ATG 分腿蹲/膝过脚尖":"ATG Split Squat","蜥蜴转体/核心抗旋":"Lizard Rotation / Anti-Rot","跳深/超等长骨密度":"Drop Jump / Osteogenic Plyo","指力板悬垂":"Hangboard","提踵/胫骨前肌":"Calf / Tibialis","前臂腕屈伸离心":"Wrist Flex/Ext Eccentric","面拉/肩袖外旋":"Face Pull / Ext. Rotation","Zone 2 单车/跑步":"Zone 2 Bike / Run","C2 划船机间歇":"C2 Rower Intervals","VBT / 节奏目标":"VBT / Tempo Target","MV 0.30-0.50 m/s 或 离心3秒":"MV 0.30–0.50 m/s or 3s ecc","所属训练体系 (可多选)":"Domains (Multi-Select)","科学依据":"Scientific Rationale","动作要领 (每行一条)":"Key Cues (1 per line)","常见雷区 (每行一条)":"Common Pitfalls (1 per line)","💾 保存动作":"💾 Save to Backend JSON","🎯 现场等价平替引擎":"🎯 Smart Equivalence Swap Engine","🎯 智能同效平替":"🎯 Smart Equivalent Swaps","🔍 搜索全库 (1,300+)":"🔍 Search Full Library (1,300+)","🔍 进一步按中文/英文/器械筛选（如：哈克、史密斯、哑铃、绳索、单臂...）":"🔍 Filter by name / equipment (e.g. Hack, Smith, Dumbbell, Cable, Single-Arm...)","✈️ 旅游 / 🤒 生病停练与少练 · 后续周期动态重排":"✈️ Travel / 🤒 Illness Disruption & Dynamic Re-Ramp","中断类型 *":"Disruption Type *","✈️ 旅游 / 出差 (可停练或极简少练保底)":"✈️ Travel / Trip (Stop or Minimal MED)","🤒 生病 / 身体不适 (遵循 Neck-Check 医学法则)":"🤒 Illness / Sick (Neck-Check Protocol)","症状分级 (Neck-Check 颈部检查法则)":"Symptom Severity (Neck-Check Rule)","🟡 颈部以上轻症 (微鼻塞/流涕·无发烧·RHR正常)":"🟡 Above-Neck Mild (Stuffy nose, no fever, normal RHR)","🔴 颈部以下 / 发烧 / 胸闷咳嗽 / 全身酸痛 (强制停练)":"🔴 Below-Neck / Fever / Chest Cough / Body Aches (Forced Rest)","期间训练模式":"Training Mode During Disruption","⚡ 少练模式 (自动推荐最小有效剂量 MED 微课表)":"⚡ Minimal Mode (Auto MED Micro-Workouts)","🛌 完全停练 (0负荷被动减载 / 仅保留 NSDR)":"🛌 Complete Stop (0-Load Passive Deload / NSDR Only)","旅途可用器械环境 (精准生成推荐动作)":"Available Travel Equipment","🏨 纯酒店房间 · 零器械自重 + 户外跑":"🏨 Hotel Room Only · Bodyweight + Easy Run","🏋️ 酒店基础健身房 · 哑铃 + 单车":"🏋️ Hotel Gym · Dumbbells + Bike","🧗 攀岩便携套装 · 指力块/门框 + 弹力带":"🧗 Portable Climber Kit · Hang Block + Bands","开始日期 *":"Start Date *","结束日期 *":"End Date *","后续周期动态调整策略 (Re-Ramp & Periodization)":"Post-Disruption Re-Ramp Strategy","📅 自动顺延周期结束日 + 插入重启阶梯 (推荐 · 不浪费主训周)":"📅 Extend Cycle End Date + Insert Re-Ramp (Recommended)","🎯 保持原定结束日不变 · 自动压缩重排剩余周":"🎯 Keep Original End Date · Compress Remaining Weeks","备注 (如：埃及红海潜旅 / 轻感冒)":"Note (e.g. Red Sea Trip / Mild Cold)","🚀 保存并动态重算后续周期":"🚀 Save & Recompute Cycle","🛑 纵向防呆审计拦截：当前排班存在严重生理冲突":"🛑 6-Axis Guard Blocked: Severe Physiological Conflicts Detected","⚠️ 我知晓风险，强制生成":"⚠️ Acknowledge Risk & Force Generate","返回手动调整":"Back to Manual Edit","🛠️ 一键自动修复蓝图":"🛠️ Auto-Fix Blueprint","间歇计时器":"Interval Timer","跳过当前阶段":"Skip Phase","关闭浮窗":"Close","📱 iPhone 局域网直连 & PWA 离线同步":"📱 iPhone LAN Direct & PWA Offline Sync","🔍 从本地 GitHub 动图库可视化重绑 GIF":"🔍 Pick & Re-Bind Local GitHub GIF","🧊 解绑GIF（改用内置3D人偶）":"🧊 Unbind GIF (Use 3D Mannequin)","🔍 搜索英文原名/中文名（如：barbell bench press / squat / pulldown / cable fly / lateral raise...）":"🔍 Search GIFs (e.g. barbell bench press / squat / pulldown / cable fly / lateral raise...)","📦 生成本周独立离线训练包 (.html 含 GIF)":"📦 Export Standalone Offline Weekly Pack (.html + 3D/GIF)","📥 导入手机端回传的本周训练记录":"📥 Import Mobile Weekly Training Return","方式 A：选择手机回传的":"Method A: Select mobile return file","📂 选择 .json 回传文件":"📂 Select .json Return File","方式 B：直接粘贴从手机 HTML Pocket / 微信复制的回传 JSON 文本":"Method B: Paste JSON text copied from HTML Pocket / WeChat","等待选择文件或粘贴回传数据...":"Waiting for .json file or pasted return data...","✅ 导入合并至电脑日志与课表":"✅ Import & Merge into PC Logs","解绑此 GIF":"Unbind GIF","▶ 播放":"▶ Play","关闭":"Close","清空":"Clear","收起":"Hide","🔍 搜索中文名、英文名、目标肌群、生物力学模式（如：髌腱、Sloper、ATG、跳深、助力带...）":"🔍 Search exercises, muscles, patterns (e.g. Squat, Patellar, Sloper, ATG, Drop Jump...)","📚 动作库":"📚 Exercise Library","动作库":"Exercise Library","🎯 微调排班与 1–10 配额":"🎯 Edit Schedule & 1–10 Quotas","🧪 载入 28 天 sRPE + VBT 演示数据":"🧪 Load 28-Day sRPE + VBT Demo","🧹 清除演示数据":"🧹 Clear Demo Data","📌 已生效动态调课：":"📌 Active Schedule Disruptions:","＋ 新增":"＋ Add","🗑️ 删除并恢复原课表":"🗑️ Delete & Restore Schedule","✅ 格式校验通过：":"✅ Format Verified:","❌ JSON 格式不完整，请确认已完整复制全部回传内容。":"❌ Incomplete JSON. Please copy the full return payload.","PRO v7.0 · 全功能单文件离线OS (内置1346动作库 · GLB可选内嵌 · 勾选式双向回传)":"PRO v7.0 · Full Single-File Offline OS (1,346 Library · Optional GLB · Selective Sync)","📦 导出离线OS (.html)":"📦 Export Offline OS (.html)","📤 导出修改回传电脑 (.json)":"📤 Export Sync (.json)","📥 导入同步包":"📥 Import Sync Pack","📥 导入手机/跨端同步包（支持勾选合并：计划 / PR / 日志）":"📥 Import Sync Pack (Selective Merge: Plan / PR / Logs)","方式 A：选择手机回传的":"Method A: Select exported","APEX_OS_Sync_*.json 或 APEX_Return_W*.json":"APEX_OS_Sync_*.json or APEX_Return_W*.json","文件":"file","✅ 按勾选项目合并导入":"✅ Merge Selected Sections","等待选择 .json 文件或粘贴手机回传文本...":"Waiting for .json file or pasted sync payload...","在此粘贴 {\"schema\":\"apex_pocket_return_v1\", ...}":"Paste {\"schema\":\"apex_full_sync_v2\", ...} here","在此粘贴 {\"schema\":\"apex_full_sync_v2\", ...}":"Paste {\"schema\":\"apex_full_sync_v2\", ...} here","🧊 3D已验证":"🧊 3D Verified","🎬 暗夜GIF":"🎬 Dark GIF","🎬 实拍GIF":"🎬 Native GIF","🧊 3D+GIF":"🧊 3D+GIF","解绑此 GIF":"Unbind GIF","暂无已绑定的动作 GIF，请点击上方「🔍 重绑本地GIF」或「📤 上传GIF」。":"No GIF bound yet. Click Pick GIF or Upload above."};
const I18N_PHRASES = [["已标记全部高 CNS / 跳深 / 极限指力与 Projecting！点击右侧按钮按 Schema v2 退阶链一键切换为安全恢复替代项。","All high-CNS, plyo, max-hang & projecting items flagged! Click auto-regress to swap to safe recovery alternatives."],["拉取后的单个 HTML 已内置全部样式、逐组录入表、离线计时器与内嵌 GIF，电脑关机也能在岩馆/力量房 100% 离线使用。","Self-contained HTML includes full 3D Mannequin, embedded GIFs, per-set logger & offline timer — works 100% offline!"],["高 CNS 主项保重量减组；骨密度跳深降阶；极限抱石降技术局。支持点击单动作或右侧按 Schema v2 退阶链一键替换。","Keep load & cut sets on high-CNS lifts; regress drop jumps & limit bouldering. Tap any exercise or use Schema v2 auto-regress."],["当前周期暂无旅游或生病中断事件。如计划出差/旅游或突发感冒，点右上角按钮录入，系统会自动推荐期间微课表并动态重排后续周。","No travel or illness events scheduled. Click '+ Add Travel / Illness Event' to auto-generate MED micro-workouts & post-return re-ramp."],["48h 同部位恢复窗口、7 大肌群 MV–MRV 容量区间、上下肢/推拉结构、1–10 配额一致性、周中枢 RTS","48h recovery windows, 7-muscle MV–MRV landmarks, structural ratios, 1–10 quota alignment, weekly RTS"],["恢复窗口零冲突：冷疗/桑拿/漂浮/Compex 均精准匹配非钝化时段，周平均恢复速率提升","Zero timing conflicts: Cold/Sauna/Float/Compex cleanly aligned; avg recovery rate boosted by"],["iPhone Safari 局域网直连地址（同 Wi-Fi 或 Tailscale）：","iPhone LAN URL (Same Wi-Fi or Tailscale):"],["方式 1：手机 HTML Pocket 直接 GET 拉取（推荐 · 零文件搬运）","Method 1: Mobile HTML Pocket Direct GET Download (Recommended)"],["开启后所有本周动作（含红黄灯退阶动作）GIF 直接打包进 HTML，彻底离线可看","Packs all weekly & regression GIFs inside HTML for 100% offline viewing"],["（以后每周打开 HTML Pocket 直接刷新此地址即可拉取本周最新计划！）"," (Refresh this URL each week to pull the latest plan!)"],["自动排在上肢主项前：桡骨远端/肱骨高应变率成骨 + PAP 激活 (护腕)","Pre-press osteogenic impact (radius/humerus) + PAP (wrist-safe)"],["当前筛选下暂无匹配平替，试试切换为「全部器械」或「🔍 搜索全库」。","No matching swaps under current filter — try All Equipment or Search Full Library."],["建议点右上角「⚖️ 锁定主项自动配平预算」或在步骤 4 一键优化。","Click Auto-Balance Budget above or Auto-Optimize in Step 4."],["滑轮晨僵≥3：严禁高负荷抓握，一键退阶为 40% 踩地滑轮修复！","Pulley stiffness ≥3: Heavy grip blocked — regress to 40% density hang!"],["PRO v7.0 · 全功能单文件离线OS (内置1346动作库 · GLB可选内嵌 · 勾选式双向回传)","PRO v5.8 · Full Native Bilingual (ZH/EN) + 3D Offline Pack"],["膝痛≥2：已屏蔽下肢高冲击跳深，建议一键退阶为髌腱等长/低冲击","Knee pain ≥2: Lower drop jumps blocked — regress to patellar iso"],["65–72% HRmax 鼻呼吸 · 错开 Z4/Z5 日","65–72% HRmax nasal · separate from Z4/Z5"],["项结构/配额监控提示（不拦截生成，训练中留意监控即可）：","monitoring warnings (non-blocking — track during training):"],["红灯熔断：今日停做高载项目，一键退阶为安全替代/修复项","RED Override: Pause high-load work — regress to safe rehab"],["自动排在下肢主项前：股骨颈/胫骨成骨冲击 + PAP","Pre-squat osteogenic impact (hip/tibia) + PAP"],["① 先选大框架（点击展开填小类，支持多框架叠加）：","① Pick Macro Category (click to open sub-modules, stack freely):"],["黄灯保重砍组：保留重量减少组数，或一键温和退阶","Yellow: Keep load, cut sets or regress"],["膝痛≥2：建议重深蹲一键退阶为低剪切/倒走雪橇","Knee pain ≥2: Regress heavy squat to low-shear / reverse sled"],["30°斜凳 · 3秒离心 (稳守胸肌MV底线)","30° incline · 3s ecc (chest MV floor)"],["178 高步频鼻呼吸 · 错开 Z4/Z5 日","178 spm nasal · separate from Z4/Z5"],["黄金高产区间：主次分明，卡在恢复槽位甜点区内。","Optimal Productive Zone: Clear priorities inside recovery cap."],["6大组织战前曲线全周健康 · 恢复手段平均加速","All 6 tissue curves healthy · Modality avg boost"],["载入 28 天 sRPE + VBT 演示数据","Load 28d sRPE + VBT Demo"],["黄灯：降箱高至20cm或一键退阶为低冲击跳箱","Yellow: Lower box to 20cm or regress to box jump"],["黄灯：上肢冲击建议一键退阶为零腕冲击药球砸地","Yellow: Regress upper plyo to wrist-safe medball slam"],["强度强化 (Intensification)","Intensification"],["项严重纵向冲突（已标出具体冲突日与耗能动作）","severe conflicts (days & top stressors traced below)"],["训练压力平衡 TSB (CTL − ATL)","Training Stress Balance TSB"],["正在启动 Three.js 3D 引擎...","Initializing Three.js 3D Engine..."],["内嵌本周动作 GIF 动图 (Base64)","Embed Weekly Exercise GIFs (Base64)"],["峰值过载 (Peak Overreach)","Peak Overreach"],["严格双脚踩地 40% 拉力 · 滑轮营养泵","Feet on floor 40% load · pulley collagen pump"],["恢复预算充裕：中枢神经与肌腱恢复余量极佳。","Budget Healthy: Ample CNS & tendon recovery margin."],["骨骼重塑遵循局部特异性：建议在上肢/推日点","Bone remodeling is site-specific: add Upper Bone/PAP on a push/upper day"],["RTS 外周应力 (Peripheral)","RTS Peripheral Stress"],["黄灯：建议极限死磕一键退阶为技术容量局","Yellow: Regress limit projecting to tech volume"],["容量爬坡 (Accumulation)","Accumulation"],["Schema v2 生物力学与恢复档案","Schema v2 Biomechanics & Recovery Profile"],["副交感神经重启 · 拉高次日 HRV","Parasympathetic reset · boosts next-day HRV"],["轻勾手柄防炸前臂 · 错开 Z2 日","Light hook grip · separate from Z2"],["冷疗钝化警报：超量恢复收益 -65%","Cold Blunting Alert: Supercompensation -65%"],["腘绳肌与臀 (Hams/Glute)","Hams & Glutes"],["RTS 中枢应力 (Central)","RTS Central Stress"],["暂无历史日志。在周课表勾选完成项并点","No logs yet. Check off sets on Weekly Plan and click "],["混合耐力 & VO2max 冲刺期","Hybrid Endurance & VO2max Block"],["与 Z2 日严格错开 · 轻勾手柄","Separate from Z2 · light hook grip"],["叠加实时 HRV/滑轮状态 (关)","Live HRV/Pulley Overlay (OFF)"],["预估 Foster sRPE 负荷","Est. Foster sRPE"],["累计 Foster sRPE 负荷","Total Foster sRPE"],["GitHub 1,300+ 扩展库","GitHub 1,300+ Extended"],["离线待同步队列 (Outbox)：","Pending Outbox Queue: "],["下肢骨密度冲击 (股骨颈/胫骨)","Lower Bone Impacts (Hip/Tibia)"],["Zone 2 / Z4-5 时长","Zone 2 / Z4-5 Duration"],["已连接 PC 后端 (实时写盘)","Connected to PC Backend (Live)"],["减载超量恢复 (Deload)","Deload & Supercompensation"],["直立躯干前链保底 · 解放下背","Upright quad focus · low spine load"],["背部/拉力 (Back+攀岩)","Back / Pull (+Climb)"],["手指与前臂 (Fingers)","Fingers & Forearms"],["最佳生长区 (MEV–MAV)","Optimal Growth (MEV–MAV)"],["上肢骨密度冲击 (桡骨/肱骨)","Upper Bone Impacts (Radius/Humerus)"],["360°查看各视角与主发力红区"," for 360° orbit & active muscles"],["离线缓存模式 (本地安全暂存)","Offline Cache Mode (Queued Locally)"],["符合 80/20 极化耐力模型","Matches 80/20 Polarized Model"],["（其余体系不低于维持底线 1）","(all other domains stay ≥ MV 1)"],["ATG 关节与肌腱深度重塑期","ATG & Tendon Remodeling Block"],["顶峰收缩2秒 · 挂脚防抽筋","2s peak hold · dorsiflex ankles"],["零腕冲击上肢成骨/RFD维持","Wrist-safe upper osteogenic / RFD"],["跟腱弹簧刚性 + 成骨微刺激","Achilles spring stiffness + osteogenic hops"],["6 维纵向防呆审计全绿通过：","6-Axis Longitudinal Guard PASSED: "],["全周 6 系统综合战前准备度","Weekly 6-System Avg Pre-Session Readiness"],["Zone 5 VO2max","Zone 5 VO2max"],["严格 10-15% 掉速停","Stop at 10–15% VL"],["单臂弧形轨迹 · 护腰抗旋","Single-arm arc row · spine-safe anti-rot"],["当日恢复手段 (可多选)：","Day Recovery Modalities (multi-select):"],["已选理疗/恢复手段综合收益","Selected Recovery Modality ROI"],["肩部与肩袖 (Delts)","Shoulders & Cuff"],["主项 VBT 神经驱动均值","Avg VBT Mean Velocity"],["确认无冲突，生成并激活周期","Confirm & Activate Cycle"],["VBT 绝对力量冲刺周期","VBT Max Strength Block"],["适应积累 (Intro)","Intro / Adaptation"],["单边后侧链保底与骨盆纠偏","Unilateral posterior chain & pelvic alignment"],["借力推举强化全身 RFD","Push press full-body RFD"],["对握护肩 · VBT监控","Neutral grip shoulder-safe · VBT"],["最高专项冲刺 (MRV)","Peak Sprint (MRV)"],["小类（点选勾选/取消）："," (click to toggle):"],["与恢复手段窗口全部合理！"," & recovery timing all optimal!"],["骨密度靶点盲区（缺上肢）","Bone Target Gap (Missing Upper Body)"],["骨密度靶点盲区（缺下肢）","Bone Target Gap (Missing Lower Body)"],["股四头肌 (Quads)","Quads"],["核心与抗旋 (Core)","Core & Anti-Rot"],["高载冲刺区 (近MRV)","High Load (Near MRV)"],["统一 EWMA ACWR","Unified EWMA ACWR"],["Enode Pro 均速","Enode Pro Avg MV"],["固定“当周最新”短地址：","Fixed current-week shortcut URL: "],["下载本周离线 .html","Download Weekly .html"],["已移除动作并保存至本周期","Exercise removed & cycle saved"],["Zone 4 阈值C2","Zone 4 C2 Row"],["4.5s极慢离心护跟腱","4.5s slow eccentric Achilles rehab"],["4秒慢离心防高尔夫球肘","4s slow ecc · climber's elbow prehab"],["骨盆中立与核心分节控制","Pelvic neutral & segmental core control"],["胸大肌 (Chest)","Chest"],["伤病高危 (>1.5)","Injury High Risk (>1.5)"],["同时自动归档一份到电脑","Auto-archived in PC "],["即可入库驱动多维统计。"," to save and update analytics."],["纯增肌与攀岩平衡周期","Hypertrophy & Climbing Hybrid Block"],["避开课后4-6h冰浴","Avoid Ice/Cryo 4-6h post"],["Zone 2 轻松跑","Zone 2 Easy Run"],["C2 Z4/Z5交替","C2 Z4/Z5 A/B"],["掉速 > 20% 停","Stop at >20% VL"],["髌腱重载等长胶原重塑","Heavy patellar tendon isometric remodeling"],["水平推肥大/MV保底","Horizontal push hypertrophy / MV"],["次要维持 (MEV)","Min Effective (MEV)"],["主力发展 (MAV)","Primary Dev (MAV)"],["τ 恢复速率加权提速","Weighted τ Recovery Speed Boost"],["低于维持 (<MV)","Below MV (<MV)"],["累计杠铃/器械总吨位","Total Tonnage Lifted"],["全部 6 维防呆通过","All 6-Axis Guards Passed"],["打开完整逐组录入弹窗","Open Full Per-Set Logger"],["🟢 绿灯满血状态：","🟢 GREEN Ready: "],["🟡 黄灯警惕状态：","🟡 YELLOW Caution: "],["🔴 红灯熔断触发：","🔴 RED Override Triggered: "],["气压靴静脉回流排酸","Air Relax Compression"],["基础拉伸与营养补充","Basic Mobility & Nutrition"],["避课后4-6h冰浴","No Ice/Cryo <6h post"],["下肢骨密度/PAP","Lower Bone/PAP"],["上肢骨密度/PAP","Upper Bone/PAP"],["Zone 2 单车","Zone 2 Bike"],["ATG 膝踝全幅度","ATG Lower"],["Pogo 弹性小跳","Pogo Hops"],["NSDR 被动休息","NSDR Rest"],["无离心膝周滑液灌注","Zero-eccentric knee perfusion"],["ATG 全屈膝韧性","ATG full knee-flexion resilience"],["最低维持 (MV)","Maintenance (MV)"],["拉背↔巅峰攀岩冲突","Pulling ↔ Limit Climbing Conflict"],["拉背↔抱石衔接提示","Pulling ↔ Bouldering Caution"],["生理组织 / 系统","Tissue / System"],["维持区间 (MV)","Maintenance (MV)"],["仅显示有GIF动图","With GIF Only"],["立即检测连接并同步","Sync Now"],["实时工作重量速览：","Live Working Load Targets: "],["暂无心肺时长数据。","No cardio duration data yet."],["本周一键智能退阶","Auto-Regress Week"],["攀岩极限突破周期","Limit Climbing Breakthrough Block"],["侧重攀岩极限突破","Focus: Limit Climbing"],["下肢·A/B交替","Lower A/B"],["上肢推(胸/肩)","Upper Push"],["上肢拉(背/臂)","Upper Pull"],["20mm极限挂板","Max Hangboard"],["强制佩戴助力带！","Straps Required! "],["赤脚闭眼本体感觉","Barefoot eyes-closed proprioception"],["ATG 深度开髋","ATG deep hip opening"],["4秒离心肩袖外旋","4s ecc rotator cuff ext. rotation"],["打开髋屈肌与胸椎","Open hip flexors & thoracic spine"],["上胸持续张力充血","Upper chest constant-tension pump"],["RFD 神经激活","RFD neural primer"],["攀岩垂直拉力底线","Climbing vertical pull baseline"],["恢复曲线谷底碰撞","Recovery Curve Trough Collision"],["恢复曲线偏低提示","Low Pre-Session Readiness"],["全周中枢负荷过载","Weekly CNS Overload"],["手指滑轮平均晨僵","Avg Finger Pulley Stiffness"],["查看同效现场平替","Smart Equivalent Swaps"],["离线包缓存时间：","Last Cached: "],["至少保留 1 组","Keep at least 1 set"],["归来重启过渡周","Return-to-Play Re-Ramp Week"],["因中断自动顺延","Auto-extended"],["下肢·深蹲主导","Lower Squat"],["下肢·硬拉主导","Lower Hinge"],["全身VBT复合","Full-Body VBT"],["抱石容量/技术","Climb Tech/Vol"],["40%踩地悬垂","40% Density Hang"],["髌腱65°等长","Patellar 65° Iso"],["跟腱/前臂离心","Achilles/Wrist Ecc"],["爬前灵活/肩袖","Pre-Climb Mobility"],["强制佩戴助力带","Straps Required"],["极速轻载不力竭","Fast light reps, no failure"],["核心抗侧屈收尾","Anti-lateral core finisher"],["双脚踩地下拉力","foot-on-floor pull"],["三角肌中束宽度","Lateral delt hypertrophy"],["SBD腰带护膝","SBD belt & sleeves"],["分 (加权系数","pts (Weighted"],["48h恢复冲突","48h Recovery Conflict"],["配额与排班脱节","Quota / Schedule Mismatch"],["超量恢复最高峰","Peak Supercomp"],["全周0低谷碰撞","0 Trough Collisions"],["τ 加速目标：","τ Boost Targets: "],["指标 / 部位","Metric / Muscle"],["体能新鲜/超量","Fresh / Peaking"],["启动专项计时器","Launch Timer"],["科学依据与原理","Scientific Rationale"],["常见代偿与雷区","Common Pitfalls"],["备选网卡地址：","Alt LAN URLs: "],["当前连接状态：","Connection: "],["高强度占比偏高","High-intensity ratio too high"],["100% 按","Execute 100% of"],["还原全部退阶","Restore All"],["10°C冰浴","10°C Ice Bath"],["Cryo冷疗","Cryotherapy"],["2XU恢复裤","2XU Compression"],["上肢推拉综合","Upper Push/Pull"],["普拉提+平衡","Pilates & Balance"],["完整表/备注","Full Table / Notes"],["膝前减震防线","Anterior knee shock absorber"],["高踩脚踝背屈","High-step ankle dorsiflexion"],["激活肩胛稳定","Scapular stability primer"],["胸肌彻底充血","Full chest pump"],["脊柱轴向过载","Spinal Axial Overload"],["手指滑轮高危","Finger Pulley High Risk"],["心肺干扰冲突","Cardio Interference Conflict"],["中枢连续轰炸","Consecutive High-CNS Overload"],["恢复窗口冲突","Recovery Window Conflict"],["部位完全缺失","Missing Muscle Group"],["部位容量不足","Volume Below MV"],["部位容量超限","Volume Above MRV"],["超MRV预警","Above MRV Alert"],["近 28 天","Last 28d"],["近 90 天","Last 90d"],["清除演示数据","Clear Demo Data"],["减载/新鲜期","Deload / Fresh"],["负荷攀升警戒","Load Ramp Caution"],["肌腱状态良好","Tendons Healthy"],["注意滑轮减载","Deload Pulleys"],["加载更多动作","Load More Exercises"],["已迁移 v2","Schema v2"],["恢复时间窗:","Recovery Windows:"],["核心动作要领","Key Execution Cues"],["离线随身 ·","Offline ·"],["含内嵌GIF","With GIFs"],["随身训练模式","Pocket Focus Mode"],["需填写 PR","Set PR"],["当前恢复灯：","Current Readiness: "],["计划执行。","plan as prescribed. "],["还原原动作","Restore Original"],["病休调整周","Illness Recovery Week"],["旅游调整周","Travel Adjusted Week"],["周期区间：","Cycle: "],["已动态顺延","Extended"],["远红外桑拿","Far-IR Sauna"],["镁盐漂浮舱","Magnesium Float Tank"],["被动休息日","Passive Rest Day"],["自动汇总:","Auto:"],["RTS中枢","RTS CS"],["拮抗腕背伸","Antagonist wrist extension"],["润滑肩关节","Lubricate shoulder capsule"],["垂直推平衡","Vertical push balance"],["轻载/恢复","Light / Recovery"],["曲线检测到","Curves detected"],["处低谷碰撞","trough collision(s)"],["处偏低提醒","Low Readiness Warnings"],["实时叠加中","Live Overlay ON"],["节点透视：","Day Inspector: "],["恢复手段：","Recovery: "],["负荷周平均","Load Weeks Avg"],["近 7 天","Last 7d"],["数据积累中","Building Data"],["黄金甜蜜区","Sweet Spot"],["积累疲劳中","Building Fatigue"],["核心精品库","Core Curated"],["运行时推断","Inferred"],["标准肌群:","Muscles:"],["专项参数:","Specialized:"],["目标肌群:","Target:"],["编辑此动作","Edit Exercise"],["独立离线包","Offline Weekly Pack"],["复制URL","Copy URL"],["极速轻量版","Lite (3D Only)"],["主要来源：","Sources: "],["当前来源：","Sources: "],["已勾选完成","Checked completed"],["本日退阶","Regress Day"],["一键退阶","Regress"],["筋膜放松","Foam Roll"],["巅峰抱石","Limit Projecting "],["最大VL","Max VL"],["均RPE","Avg RPE"],["全部打钩","Check All"],["肩袖保护","Rotator cuff prehab"],["激活热身","Warm-up"],["肩袖热身","Cuff Warm-up"],["超出预算","Over Budget"],["② 填选","② Select Sub-Modules in "],["近MRV","Near MRV"],["0组缺失","0 sets (Missing)"],["周期总计","Cycle Total"],["全部历史","All Time"],["全部动作","All Exercises"],["B站教程","Bilibili"],["退阶链:","Regression Chain:"],["删除动作","Delete"],["已连 ·","Online ·"],["条待同步"," pending"],["绿灯满血","GREEN Ready"],["黄灯减组","YELLOW Cut"],["红灯熔断","RED Stop"],["滑轮减重","Pulley Assist"],["平替簇:","Swap Group:"],["滑轮晨僵","Pulley Stiffness"],["中枢应力","Central Stress"],["外周应力","Peripheral Stress"],["替换动作","Swap Exercise"],["已保存至","Saved to"],["/双哑铃"," (pair)"],["本周：","This Wk: "],["加一组","Add Set"],["助力带","Straps"],["退阶自","Regressed from "],["战前:","Pre:"],["检测到","Detected"],["主耗能","Primary Load"],["组/周","sets/wk"],["处方：","Rx: "],["监控：","Monitor: "],["动作("," ex("],["同步中","Syncing"],["待同步"," pending"],["推:拉","Push:Pull"],["安全线","Limit"],["警戒线","Warn"],["握力:","Grip:"],["定位：","Trace: "],["建议：","Tip: "],["达成率","Adherence"],["总吨位","Total Vol"],["计时器","Timer"],["/单手","/hand"],["/每手","/hand"],["/单臂","/arm"],["/单侧","/side"],["/每侧","/side"],["/每只","/ea"],["/单腿","/leg"],["/双手"," total"],["双哑铃","pair"],["已完","Done"],["吨位","Vol"],["顶组","Top"],["均速","Avg MV"],["外周","PS"],["冲突","Conflict"],["合理","Optimal"],["超限","Over MRV"],["低谷","Min"],["均值","Avg"],["峰值","Peak"],["战前","Pre"],["战后","Post"],["每周","Weekly"],["可切","Switch to "],["肌群","Muscle"],["肌腱","Tendon"],["缓存"," cached"],["待传"," queued"],["导出","Export"],["目录"," folder"],["复制","Copy"],["预估","Est."],["红线","Limit"],["自重","BW"],["负重","Added"],["编辑","Edit"],["删除","Delete"],["周一","Mon"],["周二","Tue"],["周三","Wed"],["周四","Thu"],["周五","Fri"],["周六","Sat"],["周日","Sun"],["演示","Demo"],["移除","Remove"],["单手","per hand"],["导入手机/跨端同步包（支持勾选合并：计划 / PR / 日志）", "Import Sync Pack (Selective Merge: Plan / PR / Logs)"],["按勾选项目合并导入", "Merge Selected Sections"],["导入同步包", "Import Sync Pack"],["导出离线OS (.html)", "Export Offline OS (.html)"],["导出修改回传电脑 (.json)", "Export Sync (.json)"],["全功能单文件离线OS", "Full Single-File Offline OS"],["内置1346动作库", "1,346 Built-in Library"],["GLB可选内嵌", "Optional GLB"],["勾选式双向回传", "Selective Sync"],["或 APEX_Return_W*.json", "or APEX_Return_W*.json"],["在此粘贴", "Paste here:"],["方式 A：选择手机回传的", "Method A: Select exported"]];

const DOM_I18N = {
  _obs: null,
  _busy: false,

  toEn(raw) {
    if (!raw || typeof raw !== "string") return raw;
    if (!/[\u4e00-\u9fff]/.test(raw)) return raw;
    const trimmed = raw.trim();
    if (I18N_EXACT[trimmed] !== undefined) {
      return raw.replace(trimmed, I18N_EXACT[trimmed]);
    }
    let s = raw;
    s = s.replace(/第\s*(\d+)\s*\/\s*(\d+)\s*轮/g, "Round $1 / $2");
    s = s.replace(/第\s*(\d+)\s*\/\s*(\d+)\s*周/g, "Week $1 / $2");
    s = s.replace(/共\s*(\d+)\s*个动作/g, "$1 exercises");
    s = s.replace(/(\d+)\s*组\s*×\s*(\d+(?:-\d+)?)\s*次\/侧/g, "$1×$2/side");
    s = s.replace(/(\d+)\s*组\s*×\s*(\d+(?:-\d+)?)\s*次/g, "$1×$2");
    s = s.replace(/(\d+)\s*轮\s*×/g, "$1 rounds ×");
    s = s.replace(/([AB])周/g, "Wk $1");
    s = s.replace(/·今/g, "·Today");
    s = s.replace(/(\d+(?:\.\d+)?)\s*组(?![织成合])/g, "$1 sets");
    s = s.replace(/(\d+(?:-\d+)?)\s*次\/侧/g, "$1/side");
    s = s.replace(/(\d+(?:-\d+)?)\s*次(?![日])/g, "$1 reps");
    s = s.replace(/(\d+(?:-\d+)?)\s*分钟/g, "$1m");
    s = s.replace(/(\d+(?:-\d+)?)\s*小时/g, "$1h");
    s = s.replace(/(\d+(?:-\d+)?)\s*秒/g, "$1s");
    s = s.replace(/休\s*(\d+)/g, "Rest $1");
    s = s.replace(/掉\s*>0\.06m\/s/g, "Drop >0.06m/s").replace(/掉\s*>20%/g, "Drop >20%");
    for (let i = 0; i < I18N_PHRASES.length; i++) {
      const pair = I18N_PHRASES[i];
      if (s.indexOf(pair[0]) !== -1) s = s.split(pair[0]).join(pair[1]);
    }
    s = s.replace(/：/g, ": ").replace(/，/g, ", ").replace(/。/g, ". ")
         .replace(/（/g, " (").replace(/）/g, ")").replace(/「/g, '"').replace(/」/g, '"')
         .replace(/、/g, ", ").replace(/；/g, "; ").replace(/  +/g, " ");
    return s;
  },

  _skipEl(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    if (tag === "SCRIPT" || tag === "STYLE") return true;
    if (el.id === "langToggleBtn" || el.getAttribute("data-no-i18n") === "1") return true;
    return false;
  },

  applyToTree(root) {
    if (!root) return;
    const en = isEn();
    this._busy = true;
    try {
      const walk = (node) => {
        if (!node) return;
        if (node.nodeType === 3) {
          if (node.parentElement && this._skipEl(node.parentElement)) return;
          if (en) {
            if (node.__zhOrig === undefined) node.__zhOrig = node.nodeValue;
            if (/[\u4e00-\u9fff]/.test(node.nodeValue)) {
              const tr = this.toEn(node.nodeValue);
              if (tr !== node.nodeValue) node.nodeValue = tr;
            }
          } else if (node.__zhOrig !== undefined) {
            if (node.nodeValue !== node.__zhOrig) node.nodeValue = node.__zhOrig;
          }
          return;
        }
        if (node.nodeType !== 1 || this._skipEl(node)) return;
        ["placeholder", "title"].forEach(attr => {
          const val = node.getAttribute(attr);
          const dsKey = attr === "placeholder" ? "zhPh" : "zhTi";
          if (en) {
            if (val && /[\u4e00-\u9fff]/.test(val)) {
              if (node.dataset[dsKey] === undefined) node.dataset[dsKey] = val;
              const tr = this.toEn(val);
              if (tr !== val) node.setAttribute(attr, tr);
            }
          } else if (node.dataset[dsKey] !== undefined) {
            node.setAttribute(attr, node.dataset[dsKey]);
          }
        });
        if (node.tagName === "TEXTAREA") return; // Translate placeholder/title above, never mutate user-typed value
        for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
      };
      walk(root);
      document.title = en
        ? "APEX HYBRID OS PRO v7.0 · Full Single-File Offline OS (1,346 Library · Optional GLB)"
        : "APEX HYBRID OS PRO v7.0 · 全功能单文件离线OS (内置1346动作库 · GLB可选内嵌 · 勾选式双向回传)";
    } finally {
      this._busy = false;
    }
  },

  startObserver() {
    if (this._obs || typeof MutationObserver === "undefined") return;
    this._obs = new MutationObserver((muts) => {
      if (this._busy || !isEn()) return;
      for (const m of muts) {
        if (m.type === "characterData") this.applyToTree(m.target);
        else if (m.addedNodes && m.addedNodes.length) {
          m.addedNodes.forEach(n => this.applyToTree(n));
        }
      }
    });
    this._obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
};

// Global Canvas fillText safety hook: guarantees zero stray Chinese on ANY chart in EN mode!
(function() {
  if (typeof CanvasRenderingContext2D !== "undefined") {
    const _origFillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, maxW) {
      const s = (typeof APP !== "undefined" && APP.lang === "en" && typeof text === "string" && /[\u4e00-\u9fff]/.test(text))
        ? DOM_I18N.toEn(text)
        : text;
      return maxW !== undefined ? _origFillText.call(this, s, x, y, maxW) : _origFillText.call(this, s, x, y);
    };
  }
})();

function toggleLanguage() {
  APP.lang = APP.lang === "en" ? "zh" : "en";
  studioStorage.setItem("apex_lang", APP.lang);
  if (APP.profile) APP.profile.lang = APP.lang;
  applyStaticI18n();
  FocusPlan.render();
  renderAll();
  if (document.getElementById("tab-recovery").style.display !== "none") renderRecoveryDashboard();
  if (document.getElementById("tab-analytics").style.display !== "none") renderAnalytics();
  if (APP.currentDrawerExId && document.getElementById("drawerBackdrop").classList.contains("open")) {
    renderDrawerContent();
  }
  if (document.getElementById("pocketExportBackdrop")?.classList.contains("open")) openPocketExportModal();
  if (document.getElementById("syncModalBackdrop")?.classList.contains("open")) openSyncModal();
  if (document.getElementById("pocketImportBackdrop")?.classList.contains("open")) previewPocketImportText();
  DOM_I18N.applyToTree(document.body);
  saveProfile(true);
  toast(isEn() ? "🌐 Switched to Full English (UI + 3D Mannequin + Charts)" : "🌐 已切换为中文界面（含 3D 人偶与统计图表）");
}

function applyStaticI18n() {
  const en = isEn();
  document.documentElement.lang = en ? "en" : "zh-CN";
  const lBtn = document.getElementById("langToggleBtn");
  if (lBtn) lBtn.textContent = en ? "🌐 中文" : "🌐 EN";
  const cgNow = ClimbGradeEngine.get();
  const cBtn = document.querySelector('button[onclick="applyFocusPreset(\'climb_focus\')"]');
  if (cBtn) cBtn.textContent = en ? `🧗 Focus: Limit Climbing (${cgNow.project.font})` : `🧗 侧重攀岩极限突破 (${cgNow.project.font})`;
  applyPocketModeClass();
  SyncEngine.updateStatusBadge();
  DOM_I18N.startObserver();
  DOM_I18N.applyToTree(document.body);
}

function renderAll() {
  applyStaticI18n();
  initFilterPills();
  renderLibraryPrefUI();
  renderSchedule();
  renderPlanner();
  renderLibrary();
  renderProfile();
  renderLogs();
  if (isEn()) DOM_I18N.applyToTree(document.body);
}

if (!isStandalone()) {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  window.addEventListener("online", () => { SyncEngine.flushOutbox(false).then(() => renderAll()); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") SyncEngine.heartbeat();
  });
  setInterval(() => { if (SyncEngine.pendingCount() > 0) SyncEngine.heartbeat(); }, 30000);
}

bootstrap().then(() => { switchTab(studioStart.tab); if(studioStart.exercise && APP.exMap[studioStart.exercise]) openDrawer(studioStart.exercise); parent.postMessage({type:"motion-ready"},"*"); }).catch(() => parent.postMessage({type:"motion-error"},"*"));

window.addEventListener('message',event=>{
  if(event.source!==parent)return;
  if(event.data?.type==='motion-week-result' && event.data.start===requestedRecoveryWeek){
    for(const element of document.querySelectorAll('[data-week-day]')){
      const entry=event.data.days?.[element.dataset.weekDay];
      const fields=[];
      if(entry?.sleep!=null)fields.push(t('睡眠 ','Sleep ')+entry.sleep+' h');
      if(entry?.fatigue!=null)fields.push(t('疲劳 ','Fatigue ')+entry.fatigue+'/10');
      if(entry?.fingerSoreness!=null)fields.push(t('指部酸痛 ','Finger soreness ')+entry.fingerSoreness+'/10');
      element.textContent=fields.join(' · ') || (event.data.days?t('恢复未记录','Recovery unlogged'):t('恢复记录暂不可用','Recovery unavailable'));
    }
  }
  if(event.data?.type==='motion-export-request')parent.postMessage({type:'motion-export',payload:StandaloneStore.buildFullSyncPayload()},'*');
  if(event.data?.type==='motion-import'){
    openPocketImportModal();
    document.getElementById('pocketImportText').value=JSON.stringify(event.data.payload);
    previewPocketImportText();
  }
});
