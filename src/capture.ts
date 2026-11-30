// Laptop "Add invoices" popup: three ways in — webcam, phone as camera (QR), or upload files.
import qrcode from "qrcode-generator";
import { newCode, watchPresence } from "./room";
import { phones } from "./session";
import { $, esc } from "./ui";

type Upload = (files: File[]) => Promise<void>;
const CAM = '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>';
const PHONE = '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18h2"/>';
const UP = '<path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>';
const icon = (p: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;

export function openAddDialog(upload: Upload) {
  const d = document.createElement("dialog");
  d.className = "modal addmodal";
  document.body.append(d);
  let stop = () => {};
  d.onclose = () => { stop(); d.remove(); };
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); }); // click on the backdrop closes

  const shell = (title: string, body: string, back = true) => {
    stop(); stop = () => {};
    d.innerHTML = `<div class="mhead">${back ? `<button class="btn ghost x" id="mback" aria-label="Back">‹</button>` : ""}<h2>${title}</h2><button class="btn ghost x" id="mclose" aria-label="Close">✕</button></div>${body}`;
    $("#mclose", d).onclick = () => d.close();
    document.getElementById("mback")?.addEventListener("click", menu);
  };

  function menu() {
    shell("Add invoices", `<div class="methods">
      <button class="method" data-m="cam">${icon(CAM)}<b>Webcam</b><span>Hold the invoice up to this laptop's camera.</span></button>
      <button class="method" data-m="phone">${icon(PHONE)}<b>Use your phone</b><span>Scan a QR code and your phone becomes the camera.</span></button>
      <button class="method" data-m="up">${icon(UP)}<b>Upload photos</b><span>Pick or drop image files, 20+ at once.</span></button></div>`, false);
    d.querySelectorAll<HTMLButtonElement>("[data-m]").forEach((b) => (b.onclick = () => ({ cam: webcam, phone: phoneQR, up: files } as Record<string, () => void>)[b.dataset.m!]()));
  }

  async function webcam() {
    shell("Webcam", `<div class="camwrap"><video id="vid" autoplay playsinline muted></video><div id="flash" class="flash"></div></div>
      <p class="muted" id="camhint">Fill the frame with the page, keep it flat and well lit.</p>
      <div class="row mfoot"><span class="muted" id="shots">0 captured</span><span class="sp"></span><button class="btn pri big" id="snap" disabled>Capture</button><button class="btn" id="done">Done</button></div>`);
    $("#done", d).onclick = () => d.close();
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: "environment" } }); }
    catch (e) { $("#camhint", d).innerHTML = `<span class="err">Camera unavailable: ${esc((e as Error).message)}. Allow camera access in the address bar, or use your phone instead.</span>`; return; }
    stop = () => stream.getTracks().forEach((t) => t.stop());
    const v = $<HTMLVideoElement>("#vid", d); v.srcObject = stream;
    await v.play().catch(() => {});
    const snap = $<HTMLButtonElement>("#snap", d); snap.disabled = false;
    let n = 0;
    snap.onclick = async () => {
      const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext("2d")!.drawImage(v, 0, 0);
      const f = $("#flash", d); f.classList.remove("go"); void f.offsetWidth; f.classList.add("go");
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.92));
      if (!blob) return;
      $("#shots", d).textContent = `${++n} captured`;
      upload([new File([blob], `webcam-${Date.now()}.jpg`, { type: "image/jpeg" })]);
    };
  }

  async function phoneQR() {
    shell("Use your phone as the camera", `<div class="qrbox"><div id="qr" class="qr"><span class="spin"></span></div>
      <ol class="steps"><li>Open your phone's camera and point it at the code.</li><li>Tap the link: QuickBook opens ready to take photos.</li><li>Photos you take appear here and are read on this laptop.</li></ol></div>
      <p class="muted">Or sign in on the phone with the same account — no code needed. Code: <b class="mono" id="qcode">······</b> (10 minutes)</p>
      <div id="pstat" class="pstat"></div>`);
    try {
      const code = await newCode(), url = `${location.origin}/#/join/${code}`;
      const qr = qrcode(0, "M"); qr.addData(url); qr.make();
      $("#qr", d).innerHTML = qr.createSvgTag({ cellSize: 6, margin: 3, scalable: true });
      $("#qcode", d).textContent = code;
    } catch (e) { $("#qr", d).innerHTML = `<p class="err">${esc((e as Error).message)}</p>`; return; }
    const show = () => {
      const p = phones(), el = document.getElementById("pstat"); if (!el) return;
      el.innerHTML = p.length ? `<i class="dot ok"></i>${p.map((x) => esc(x.name)).join(", ")} connected — take photos on the phone.` : `<i class="dot off"></i>Waiting for a phone…`;
    };
    stop = watchPresence(show); show();
  }

  function files() {
    shell("Upload photos", `<label class="dropzone" id="dz"><input id="pick" type="file" accept="image/jpeg,image/png,image/*" multiple>
      ${icon(UP)}<b>Choose photos</b><span class="muted">or drop them here · JPEG or PNG · 20+ at once</span></label>`);
    const input = $<HTMLInputElement>("#pick", d), dz = $("#dz", d);
    const go = (fs: File[]) => { if (!fs.length) return; d.close(); upload(fs); };
    input.onchange = () => go([...(input.files ?? [])]);
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("drag"); };
    dz.ondragleave = () => dz.classList.remove("drag");
    dz.ondrop = (e) => { e.preventDefault(); go([...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith("image/"))); };
  }

  menu();
  d.showModal();
  return d;
}
