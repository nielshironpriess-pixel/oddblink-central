// OddBlink: er vi 2 dage frem? Huller i planen, opslag der venter på priess, næste opslag og følgere.
// Data: OddBlink Centralens offentlige overblik (kun tal og tilstande, ingen titler).
const API = "https://oddblink-central.vercel.app/api/widget";
const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const P = (light, dark) => ({ light, dark });
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o });
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    round: (icon, label, action, args, o) => Button({ action, args, hidden: o?.hidden }, Icon(icon, { label, font: 17, color: gray, width: 32, height: 32, ...o, hidden: undefined })),
    hero: (label, value, font = 34, o = {}) => VStack({ align: "leading", spacing: 2 }, t(label, 15, "regular", { color: gray }), t(value, font, "bold", { contentTransition: "numericText", accentable: true, ...o })),
    box: (o, ...kids) => VStack({ align: "leading", spacing: 6, padding: 12, background: well, cornerRadius: 16, ...o }, kids),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };
const RED = "#FF3B47";
const { t, second, round, hero, box, root: base, well: WELL, gray: GRAY, muted: MUTED } = system({
  ground: P("#17070A", "#120507"), well: P("#2B0E13", "#240A0F"), ink: "#FFFFFF", gray: P("#FFFFFFB8", "#FFFFFFAD"), accent: RED, muted: P("#FFFFFF9E", "#FFFFFF8C") });
const LEFT = { maxWidth: "infinity", frameAlign: "leading" };
const DAYS = ["I dag", "I morgen", "Overm."];
const FORMATS = ["IG", "Reel", "TikTok", "Shorts"];
const NAMES = { IG: "Instagram", Reel: "Reel", TikTok: "TikTok", Shorts: "Shorts" };
const CHANNELS = [["youtube", "YouTube"], ["tiktok", "TikTok"], ["instagram", "Instagram"]];

const holesOf = d => d ? d.days.reduce((a, day) => a + day.slots.filter(s => s.state === "hole").length, 0) : 0;
const stateAt = (d, di, fmt) => d?.days?.[di]?.slots?.find(s => s.format === fmt)?.state ?? "hole";
const SAY = { ok: "klar", wip: "i gang", hole: "mangler" };
const cell = (state, label, size = 17, w = 34, h = 22) => ZStack({ width: w, height: h },
  RoundedRectangle({ radius: 7, fill: state === "ok" ? "#FFFFFF" : state === "wip" ? { color: "#FFFFFF", opacity: 0.22 } : { color: RED, opacity: 0.22 } }),
  state === "hole" ? RoundedRectangle({ radius: 7, stroke: RED, lineWidth: 1.5 }) : null,
  Icon(state === "ok" ? "check" : state === "wip" ? "hourglass" : "warning", { style: "bold", font: size, color: state === "ok" ? "#17070A" : state === "wip" ? "#FFFFFF" : RED, label: label + ": " + SAY[state] }));
const holesWord = n => n ? n + (n === 1 ? " hul" : " huller") : "Alt dækket";
const fmtNum = n => (n ?? 0) >= 10000 ? Math.round(n / 1000) + "K" : new Intl.NumberFormat("da-DK").format(n ?? 0);
const nextLine = (ctx, d) => {
  const n = d?.next; if (!n) return "Intet planlagt";
  const at = new Date(n.at), zone = ctx.timeZone;
  const day = k => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(k);
  const diff = Math.round((Date.parse(day(at)) - Date.parse(day(new Date(ctx.now)))) / 86400000);
  const time = new Intl.DateTimeFormat("da-DK", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(at);
  return (NAMES[n.format] || n.format) + " " + (diff <= 0 ? "i dag" : diff === 1 ? "i morgen" : "om " + diff + " dage") + " " + time;
};

// Brættet: 3 dage x 4 formater
const dayNamesOf = (d, ctx) => [0, 1, 2].map(i => { const day = d?.days?.[i]?.day; const when = day ? new Date(day + "T12:00:00Z") : new Date(ctx.now + i * 86400000); return new Intl.DateTimeFormat("da-DK", { weekday: "short", timeZone: day ? "UTC" : ctx.timeZone }).format(when).replace(".", ""); });
const board = (d, { cellW, rowH, labelW, font = 13, icon = 13, tileW, tileH, dayNames = DAYS }) => VStack({ spacing: 0, align: "leading" },
  HStack({ spacing: 0, height: rowH }, Spacer({ minLength: labelW, maxWidth: labelW }), dayNames.map(n => second(n, font, { width: cellW, textAlign: "center", frameAlign: "center", color: MUTED }))),
  FORMATS.map(fmt => HStack({ spacing: 0, height: rowH },
    second(fmt, font, { width: labelW, frameAlign: "leading" }),
    DAYS.map((dn, di) => ZStack({ width: cellW, height: rowH }, cell(stateAt(d, di, fmt), fmt + " " + dn.toLowerCase(), icon, tileW, tileH))))));

const followerRow = (d, [key, name], h) => {
  const n = d?.followers?.[key] ?? 0, goal = d?.goals?.[key] || 1000, part = Math.min(1, n / goal);
  return VStack({ spacing: 6, height: h, align: "leading", ...LEFT },
    HStack({ spacing: 8 }, t(name, 15, "semibold", LEFT), second(fmtNum(n) + " / " + fmtNum(goal), 15, { fixedSize: true, monospacedDigit: true })),
    ZStack({ align: "leading", height: 8, maxWidth: "infinity", clip: "capsule" },
      Capsule({ fill: { color: "#FFFFFF", opacity: 0.18 }, height: 8 }),
      Capsule({ fill: RED, width: Math.max(8, part * 290), height: 8 })));
};

widget = {
  layout: 2,
  initialState: { d: null },
  refreshMinutes: 30,
  async load(ctx) {
    const r = await fetch(API);
    if (!r.ok) throw new Error("HTTP " + r.status + " for OddBlink overblik: " + (await r.text()).slice(0, 200));
    const j = await r.json();
    if (!j || !Array.isArray(j.days)) throw new Error("Uventet svar fra OddBlink overblik");
    ctx.state.d = { days: j.days, review: j.review ?? 0, next: j.next ?? null, followers: j.followers ?? {}, goals: j.goals ?? {} };
  },
  actions: { async refresh(ctx) { await widget.load(ctx); } },
  leftOut: { small: ["refresh"], medium: ["refresh"] },
  render(ctx) {
    const f = ctx.family, d = ctx.state.d, holes = holesOf(d), review = d?.review ?? 0;
    const root = { ...base, align: "leading", spacing: 0 };
    const top = (label, font) => hero(label, d ? holesWord(holes) : "Henter …", font, { color: holes ? RED : "#FFFFFF", minScale: 0.8 });
    const reviewLine = (font = 15) => t(review ? review + " venter på dig" : "Intet til dig", font, "semibold", { color: review ? "#FFFFFF" : GRAY, ...LEFT });
    if (f === "small") return VStack(root,
      top("2 dage frem", 28), Spacer({ minLength: 8 }),
      Dots({ data: [0, 1, 2].flatMap(di => FORMATS.map(fmt => ({ ok: 0.25, wip: 0.55, hole: 1 })[stateAt(d, di, fmt)])), rows: 4, gap: 0.3, shape: "rounded", color: RED, width: 64, height: 40, label: holesWord(holes) + " de næste 2 dage" }),
      Spacer({ minLength: 8 }), reviewLine(13));
    const refresh = round("arrow-clockwise", "Opdatér", "refresh", {}, { frameAlign: "topTrailing" });
    if (f === "medium") return HStack({ ...root, align: "top", spacing: 12 },
      VStack({ align: "leading", spacing: 0, width: 128, maxHeight: "infinity" }, top("2 dage frem", 28), Spacer({ minLength: 6 }),
        reviewLine(13), second(nextLine(ctx, d), 13, { lineLimit: 2, padding: { top: 4 } })),
      board(d, { cellW: 38, rowH: 24, labelW: 46, tileW: 32, tileH: 20, dayNames: dayNamesOf(d, ctx) }));
    const head = (withRefresh = true) => ZStack({ align: "topTrailing" }, HStack({ align: "top", ...LEFT },
      top("Plan for 2 dage frem", 34), Spacer({ minLength: 8 })), withRefresh ? refresh : null);
    const facts = VStack({ spacing: 10, align: "leading", ...LEFT },
      HStack({ spacing: 10 }, Icon("seal-check", { font: 20, color: review ? RED : GRAY }), reviewLine(15)),
      HStack({ spacing: 10 }, Icon("clock", { font: 20, color: GRAY }), t("Næste: " + nextLine(ctx, d), 15, "regular", { color: GRAY, ...LEFT })));
    const big = board(d, { cellW: 74, rowH: 32, labelW: 62, font: 15, icon: 15, tileW: 62, tileH: 26, dayNames: ["I dag", "I morgen", "Overm."] });
    const follow = h => VStack({ spacing: 10, align: "leading", ...LEFT }, t("Følgere mod målet", 17, "semibold"), CHANNELS.map(c => followerRow(d, c, h)));
    if (f === "large") return VStack(root, head(), Spacer({ minLength: 12 }), box({ padding: { vertical: 6, horizontal: 8 }, margin: { horizontal: -4 } }, big), Spacer({ minLength: 14 }), facts);
    if (f === "extraWide") return HStack({ ...root, align: "top", spacing: 32 },
      VStack({ align: "leading", spacing: 0, ...FULL }, head(false), Spacer({ minLength: 12 }), box({ padding: { vertical: 6, horizontal: 8 }, margin: { horizontal: -4 } }, big), Spacer({ minLength: 14 }), facts),
      ZStack({ align: "topTrailing", ...FULL }, VStack({ ...FULL, align: "leading", padding: { top: 40 } }, follow(44), Spacer({ minLength: 0 })), refresh));
    return VStack(root, head(), Spacer({ minLength: 12 }), box({ padding: { vertical: 6, horizontal: 8 }, margin: { horizontal: -4 } }, big), Spacer({ minLength: 14 }), facts,
      Spacer({ minLength: 20 }), follow(40), Spacer({ minLength: 0 }));
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => VStack({ spacing: 0 }, Icon("calendar", { font: 15, color: "secondary" }), Text(String(holesOf(ctx.state.d)), { font: 20, weight: "bold", lineLimit: 1, minScale: 0.6 })),
    rectangular: ctx => VStack({ align: "leading", spacing: 0, maxWidth: "infinity", frameAlign: "leading" },
      Text("OddBlink", { font: 15, weight: "semibold", lineLimit: 1 }),
      Text(holesWord(holesOf(ctx.state.d)) + " · " + (ctx.state.d?.review ?? 0) + " til dig", { font: 15, lineLimit: 1, minScale: 0.6 }),
      Text(nextLine(ctx, ctx.state.d), { font: 15, lineLimit: 1, minScale: 0.6, color: "secondary" })),
    inline: ctx => Text("OddBlink: " + holesWord(holesOf(ctx.state.d)), { lineLimit: 1, minScale: 0.6 }),
  },
};
