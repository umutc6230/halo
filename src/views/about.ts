// Hakkinda (tepsi menusunden): urun sahibi atfi + baglantilar.
import { call } from "../ipc";
import { St } from "../geometry";
import { I } from "../icons";
import { layer, type Layer } from "../notch";
import { S } from "../strings";
import { center, el, pos } from "./dom";

export function aboutLayer(): Layer {
  const L = layer("about", 420, 140, (n) => n.st === St.Panel && n.about && !n.approving);
  const logo = center(el("div", "ab-logo", I.halo), 60, 70, 56, 56);
  const name = pos(el("div", "ab-name"), 104, 34);
  const owner = pos(el("div", "ab-owner"), 104, 64);
  const links = pos(el("div", "ab-links"), 104, 88);
  const x = el("button", "pill");
  x.textContent = "X @palamut62";
  x.onclick = () => call("open_link", { url: "https://x.com/palamut62" });
  const gh = el("button", "pill");
  gh.textContent = "GitHub palamut62";
  gh.onclick = () => call("open_link", { url: "https://github.com/palamut62" });
  links.append(x, gh);
  L.el.append(logo, name, owner, links);
  call<string>("app_version").then((v) => (name.textContent = `${S.aboutTitle} ${v ?? ""}`));
  L.frame = () => {
    owner.textContent = S.owner;
  };
  return L;
}
