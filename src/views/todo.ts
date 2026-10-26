// Gorev listesi. Olculer: docs/nusa-ref/ekranlar/14-17.
import { app, emit, save, watch, type Task } from "../app";
import { I } from "../icons";
import type { Notch } from "../notch";
import { S } from "../strings";
import { el, pos } from "./dom";
import type { View } from "./panel";

const GREEN = "#30C654";

/** "0930-1030", "09:30-10:30" ya da "09:30" kabul eder. */
export function parseRange(s: string): [string, string] {
  const d = s.replace(/\D/g, "");
  const f = (x: string) => (x.length === 4 && +x.slice(0, 2) < 24 && +x.slice(2) < 60 ? `${x.slice(0, 2)}:${x.slice(2)}` : "");
  return [f(d.slice(0, 4)), f(d.slice(4, 8))];
}

export function todoView(n: Notch): View {
  const root = el("div", "v-todo");
  const count = pos(el("div", "td-count"), 44, 30);
  const label = pos(el("div", "td-label"), 44, 73);
  const addB = pos(el("button", "pill"), 41.6, 94.4, 73.6, 24);
  const editB = pos(el("button", "pill"), 120, 94.4, 70.4, 24);
  const card = pos(el("div", "td-card"), 196, 32, 179.2, 91.2);
  const list = el("div", "td-list");
  const emptyEl = el("div", "td-empty");
  emptyEl.innerHTML = `<i>${I.checklist}</i><span></span>`;
  const form = el("form", "td-form");
  const title = el("input", "td-input") as HTMLInputElement;
  title.maxLength = 80;
  const range = el("input", "td-input range") as HTMLInputElement;
  range.placeholder = "__:__-__:__";
  range.maxLength = 11;
  const rangeWrap = el("label", "td-range");
  rangeWrap.innerHTML = `<i>${I.clock}</i>`;
  rangeWrap.append(range);
  const cancel = el("button", "pill");
  cancel.type = "button";
  const saveB = el("button", "pill green");
  saveB.type = "submit";
  const btnRow = el("div", "td-btns");
  btnRow.append(cancel, saveB);
  form.append(title, rangeWrap, btnRow);
  card.append(list, emptyEl, form);
  root.append(count, label, addB, editB, card);

  let adding = false;
  let editing = false;

  const close = () => {
    adding = false;
    n.setKeepOpen(false);
    paint();
  };
  addB.onclick = () => {
    adding = true;
    editing = false;
    title.value = "";
    range.value = "";
    n.setKeepOpen(true);
    paint();
    setTimeout(() => title.focus(), 30);
  };
  editB.onclick = () => {
    if (!app.todo.length) return;
    editing = !editing;
    paint();
  };
  cancel.onclick = close;
  form.onsubmit = (e) => {
    e.preventDefault();
    const t = title.value.trim();
    if (!t) return title.focus();
    const [start, end] = parseRange(range.value);
    app.todo.push({ id: Date.now(), title: t, start, end, done: false });
    save.todo();
    emit("todo");
    close();
  };
  title.onkeydown = range.onkeydown = (e) => {
    if (e.key === "Escape") close();
  };

  const row = (t: Task) => {
    const r = el("div", t.done ? "td-row done" : "td-row");
    const c = el("button", "td-check", t.done ? I.check : "");
    const s = el("span");
    s.textContent = t.title;
    r.append(c, s);
    if (t.start) {
      const tm = el("small");
      tm.textContent = t.end ? `${t.start}-${t.end}` : t.start;
      r.append(tm);
    }
    if (editing) {
      const x = el("button", "td-del", I.trash);
      x.onclick = (e) => {
        e.stopPropagation();
        app.todo = app.todo.filter((o) => o.id !== t.id);
        if (!app.todo.length) editing = false;
        save.todo();
        emit("todo");
      };
      r.append(x);
    }
    r.onclick = () => {
      if (editing) return;
      t.done = !t.done;
      save.todo();
      emit("todo");
    };
    return r;
  };

  function paint() {
    const done = app.todo.filter((t) => t.done).length;
    count.textContent = `${done}/${app.todo.length}`;
    label.textContent = S.doneToday;
    addB.innerHTML = `<i>${I.plusCircle}</i><span>${S.addTask}</span>`;
    editB.innerHTML = `<i>${I.pencil}</i><span>${S.editTask}</span>`;
    addB.classList.toggle("sel", adding);
    editB.classList.toggle("sel", editing);
    editB.classList.toggle("off", !app.todo.length);
    (emptyEl.querySelector("span") as HTMLElement).textContent = S.noTasks;
    title.placeholder = S.taskTitle;
    cancel.textContent = S.cancel;
    saveB.textContent = S.save;
    form.style.display = adding ? "" : "none";
    emptyEl.style.display = !adding && !app.todo.length ? "" : "none";
    list.style.display = !adding && app.todo.length ? "" : "none";
    list.replaceChildren(...app.todo.map(row));
  }
  watch("todo", paint);
  watch("settings", paint);
  paint();
  return { el: root, title: () => [S.todo[0] + " ", S.todo[1], GREEN], shown: () => adding && close() };
}

