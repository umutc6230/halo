// Water sekmesi: ana ekran (halka / saatlik grafik) ve ayarlar. Olculer: docs/nusa-ref/ekranlar/08-11.
import { app, dismiss, emit, notify, save, watch } from "../app";
import { I } from "../icons";
import { drink, EVERY_CHOICES, firstReminder, minuteOfDay, SNOOZE_MIN, stepEvery, WATER_DEFAULT, waterPlan } from "../logic";
import { play } from "../sound";
import { S } from "../strings";
import { arc, center, el, pos } from "./dom";
import type { View } from "./panel";

const BLUE = "#2496FC";
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function doDrink(): void {
  const refill = drink(app.waterDay, app.waterCfg, new Date());
  save.water();
  emit("water");
  if (refill) {
    notify({
      key: "refill", icon: "drop", color: BLUE, light: "#66D8FC", style: "ripple", title: S.timeToRefill, sub: S.bottleEmpty,
      actions: [{ label: S.ok, primary: true, run: () => dismiss("refill") }], ttl: 8,
    });
  }
}

export function waterReminder(): void {
  play("water");
  const plan = waterPlan(app.waterCfg);
  notify({
    key: "water", icon: "drop", color: BLUE, light: "#66D8FC", style: "ripple", title: S.timeToDrink, sub: `${plan.sip} ${S.sipNow} · ${S.daily} ${(app.waterCfg.goal / 1000).toFixed(1)} L`,
    actions: [
      {
        label: S.snooze,
        run: () => {
          app.waterDay.nextAt = minuteOfDay(new Date()) + SNOOZE_MIN;
          save.water();
          dismiss("water");
        },
      },
      { label: S.drank, primary: true, run: () => (dismiss("water"), doDrink()) },
    ],
    ttl: 0,
  });
}

export function waterView(): View {
  const root = el("div", "v-water");
  const main = el("div", "w-main");
  const set = el("div", "w-set");
  root.append(main, set);

  // ---- ana ----
  const amount = pos(el("div", "w-amount"), 44, 31), goal = el("span", "w-goal");
  const toggle = center(el("button", "w-toggle"), 178.4, 45.6, 34, 17.6);
  toggle.innerHTML = `<b>${I.bell}</b>`;
  const info = pos(el("div", "w-info"), 44, 65, 160);
  const bar = pos(el("div", "w-bar"), 44, 81.2, 151.2, 4), barFill = el("div", "fill");
  bar.append(barFill);
  const drinkB = pos(el("button", "pill blue"), 44, 98.4, 57.6, 25.6);
  const setB = pos(el("button", "pill"), 108, 98.4, 70.4, 25.6);
  const vdiv = pos(el("div", "vdiv"), 206.4, 40, 1, 80);
  const pages = pos(el("div", "w-pages"), 356, 39.5, 12, 4);
  const pd = [el("i"), el("i")];
  pages.append(...pd);
  const gauge = center(el("div", "w-gauge"), 292.8, 74.4, 80, 80);
  gauge.innerHTML =
    `<svg viewBox="0 0 80 80"><defs><linearGradient id="wg" x1="0" y1="1" x2="1" y2="0">` +
    `<stop offset="0" stop-color="${BLUE}"/><stop offset="1" stop-color="#66D8FC"/></linearGradient></defs>` +
    `<path class="track"/><path class="prog"/><circle class="head" r="3.6"/></svg><b></b><small>${I.drop}%</small>`;
  const chart = pos(el("div", "w-chart"), 216, 44, 160, 82);
  main.append(amount, toggle, info, bar, drinkB, setB, vdiv, pages, gauge, chart);
  let page = 0;
  let grow = false;
  pd.forEach((d, i) => (d.onclick = () => ((grow = i === 1 && page !== 1), (page = i), paint())));

  // ---- ayarlar ----
  const back = center(el("button", "circ", I.left), 30, 19.2, 22, 22);
  const setTitle = pos(el("div", "w-set-title"), 45.6, 9.5);
  const row = (y: number) => pos(el("div", "w-label"), 21.6, y - 8);
  const lBottle = row(50.4), lGoal = row(80), lHours = row(110.4);
  const stepper = (cx: number, y: number) => center(el("button", "circ sm"), cx, y, 20, 20);
  const bMinus = stepper(85.6, 50.4), bPlus = stepper(161.6, 50.4);
  bMinus.innerHTML = "−";
  bPlus.innerHTML = "+";
  const bottleV = center(el("div", "w-val"), 123.2, 50.4, 60, 18);
  const bottleSub = pos(el("div", "w-small"), 180.8, 38.4, 120);
  const goals = [1500, 2000, 2500, 3000].map((g, i) => {
    const b = center(el("button", "pill gsel"), 100 + i * 56, 80, 49.6, 20.8);
    b.textContent = `${(g / 1000).toFixed(1)} L`;
    b.onclick = () => ((app.waterCfg.goal = g), changed());
    return b;
  });
  const sM = stepper(85.6, 110.4), sP = stepper(161.6, 110.4), eM = stepper(205.6, 110.4), eP = stepper(281.6, 110.4);
  [sM, eM].forEach((b) => (b.innerHTML = "−"));
  [sP, eP].forEach((b) => (b.innerHTML = "+"));
  const startV = center(el("div", "w-val"), 123.5, 110.4, 44, 18), endV = center(el("div", "w-val"), 243.5, 110.4, 44, 18);
  const to = center(el("div", "w-small c"), 184, 110.4, 30, 14);
  const card = pos(el("div", "w-card"), 305.6, 36.8, 92, 64);
  // Hatirlatma sayisi: - azaltir (aralik uzar), + artirir.
  const rM = stepper(318, 51), rP = stepper(385.2, 51);
  rM.innerHTML = "−";
  rP.innerHTML = "+";
  const resetB = pos(el("button", "pill"), 305.6, 104.8, 92, 18);
  resetB.innerHTML = `<i>${I.trash}</i><span></span>`;
  set.append(back, setTitle, lBottle, lGoal, lHours, bMinus, bPlus, bottleV, bottleSub, ...goals, sM, sP, eM, eP, startV, endV, to, card, rM, rP, resetB);

  let inSettings = false;
  // Baslik panelde cizilir; sayfa degisince yeniden boyansin.
  const page2 = (on: boolean) => ((inSettings = on), paint(), window.dispatchEvent(new Event("halo-title")));
  setB.onclick = () => page2(true);
  back.onclick = () => page2(false);
  drinkB.onclick = () => doDrink();
  toggle.onclick = () => ((app.waterCfg.on = !app.waterCfg.on), changed());
  const clampMin = (v: number) => Math.min(Math.max(v, 0), 24 * 60);
  bMinus.onclick = () => ((app.waterCfg.bottle = Math.max(250, app.waterCfg.bottle - 50)), changed());
  bPlus.onclick = () => ((app.waterCfg.bottle = Math.min(2000, app.waterCfg.bottle + 50)), changed());
  sM.onclick = () => ((app.waterCfg.start = clampMin(app.waterCfg.start - 30)), changed());
  sP.onclick = () => ((app.waterCfg.start = Math.min(clampMin(app.waterCfg.start + 30), app.waterCfg.end - 60)), changed());
  eM.onclick = () => ((app.waterCfg.end = Math.max(clampMin(app.waterCfg.end - 30), app.waterCfg.start + 60)), changed());
  eP.onclick = () => ((app.waterCfg.end = clampMin(app.waterCfg.end + 30)), changed());
  rM.onclick = () => ((app.waterCfg.every = stepEvery(app.waterCfg.every, -1)), changed());
  rP.onclick = () => ((app.waterCfg.every = stepEvery(app.waterCfg.every, 1)), changed());
  // Ayar sayfasindaki Sifirla ayarlari varsayilana dondurur (bugunku icilen miktara dokunmaz).
  resetB.onclick = () => {
    app.waterCfg = { ...WATER_DEFAULT, on: app.waterCfg.on };
    changed();
  };
  function changed() {
    app.waterDay.nextAt = firstReminder(app.waterCfg, minuteOfDay(new Date()));
    save.water();
    emit("water");
  }

  const prog = gauge.querySelector(".prog") as SVGPathElement;
  const head = gauge.querySelector(".head") as SVGCircleElement;
  (gauge.querySelector(".track") as SVGPathElement).setAttribute("d", arc(40, 40, 33, 220, 280));

  function paint() {
    const c = app.waterCfg, d = app.waterDay, plan = waterPlan(c);
    const pct = Math.min(Math.round((d.taken / c.goal) * 100), 999);
    main.style.display = inSettings ? "none" : "";
    set.style.display = inSettings ? "" : "none";
    amount.replaceChildren(document.createTextNode((d.taken / 1000).toFixed(1)), goal);
    goal.textContent = ` / ${(c.goal / 1000).toFixed(1)} L`;
    toggle.classList.toggle("on", c.on);
    info.replaceChildren();
    const b = el("b");
    b.textContent = `${pct}%`;
    info.append(`${S.today} · `, b, d.nextAt >= 0 && c.on ? ` · ${S.next} ${hhmm(d.nextAt)}` : "");
    barFill.style.width = `${Math.min(pct, 100)}%`;
    drinkB.innerHTML = `<i>${I.drop}</i><span>${S.drink}</span>`;
    setB.innerHTML = `<i>${I.sliders}</i><span>${S.settings}</span>`;
    pd.forEach((x, i) => x.classList.toggle("on", i === page));
    gauge.style.display = page === 0 ? "" : "none";
    chart.style.display = page === 1 ? "" : "none";
    const sweep = 280 * Math.min(d.taken / c.goal, 1);
    prog.setAttribute("d", arc(40, 40, 33, 220, sweep));
    const a = ((220 + sweep - 90) * Math.PI) / 180;
    head.setAttribute("cx", (40 + 33 * Math.cos(a)).toFixed(2));
    head.setAttribute("cy", (40 + 33 * Math.sin(a)).toFixed(2));
    (gauge.querySelector("b") as HTMLElement).textContent = String(pct);
    paintChart();
    // ayarlar
    setTitle.textContent = S.settings;
    lBottle.textContent = S.bottle;
    lGoal.textContent = S.goal;
    lHours.textContent = S.hours;
    bottleV.textContent = `${c.bottle} ml`;
    bottleSub.replaceChildren(`${S.each} ${plan.sip} ml`, el("br"), `${S.oneBottle} ${plan.perBottle} ${S.perBottle}`);
    goals.forEach((g, i) => g.classList.toggle("on", [1500, 2000, 2500, 3000][i] === c.goal));
    startV.textContent = hhmm(c.start);
    endV.textContent = hhmm(c.end);
    to.textContent = S.to;
    card.innerHTML = `<b>${plan.reminders}</b><span>${S.reminders}</span><span class="e">${S.every} ${c.every} ${S.min}</span><hr><span><b class="s">${plan.refills + 1}</b> ${S.refills}</span>`;
    (rM as HTMLButtonElement).disabled = c.every === EVERY_CHOICES[EVERY_CHOICES.length - 1];
    (rP as HTMLButtonElement).disabled = c.every === EVERY_CHOICES[0];
    (resetB.querySelector("span") as HTMLElement).textContent = S.reset;
  }

  function paintChart() {
    const c = app.waterCfg, d = app.waterDay;
    const h0 = Math.floor(c.start / 60), h1 = Math.ceil(c.end / 60);
    const n = Math.max(h1 - h0, 1);
    const maxMl = Math.max(500, ...d.hours);
    const now = new Date().getHours();
    chart.replaceChildren();
    const gw = 122 / n;
    for (let i = 0; i < n; i++) {
      const hr = h0 + i;
      const col = pos(el("div", "w-col"), i * gw + 2, 8, gw - 4, 56);
      const f = el("div", "fill");
      const target = `${Math.min(d.hours[hr] / maxMl, 1) * 100}%`;
      if (grow) {
        // Site demosu: "sifirdan, sirayla, yay sekmesiyle buyur (uygulamadaki gibi)".
        f.style.height = "0%";
        f.style.transitionDelay = `${i * 40}ms`;
        requestAnimationFrame(() => requestAnimationFrame(() => (f.style.height = target)));
      } else f.style.height = target;
      col.append(f);
      chart.append(col);
      if ((hr - h0) % 3 === 1 || n <= 4) {
        const t = pos(el("div", "w-axis"), i * gw - 4, 68, gw + 8);
        t.textContent = String(hr).padStart(2, "0");
        chart.append(t);
      }
      if (hr === now && d.hours[hr] > 0) {
        const tip = pos(el("div", "w-tip"), Math.max(i * gw - 14, 0), 20);
        tip.textContent = `${d.hours[hr]} ml`;
        chart.append(tip);
      }
    }
    grow = false;
    ["500", "250", "0 ml"].forEach((t, i) => {
      const a = pos(el("div", "w-axis y"), 128, 4 + i * 28);
      a.textContent = t;
      chart.append(a);
    });
  }

  watch("water", paint);
  watch("settings", paint);
  paint();
  return { nav: () => !inSettings, el: root, title: () => (inSettings ? [""] : [S.water[0] + " ", S.water[1], BLUE]), shown: () => ((inSettings = false), paint()) };
}
