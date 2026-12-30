// Runs Python in a fresh, sandboxed iframe + dedicated Web Worker.
// The application never evaluates user Python in its own origin.
const workerSource = `
  importScripts("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js");
  let runtime;
  let output = "";
  let errors = "";
  const cap = (previous, next) => (previous + next + "\\n").slice(0, 65536);
  self.onmessage = async ({ data }) => {
    try {
      runtime = await loadPyodide({indexURL:"https://cdn.jsdelivr.net/pyodide/v0.26.4/full/"});
      runtime.setStdout({ batched: line => { output = cap(output, line); } });
      runtime.setStderr({ batched: line => { errors = cap(errors, line); } });
      runtime.setStdin({ stdin: () => null });
      self.postMessage({ type: "running" });
      try {
        await runtime.runPythonAsync(data.code);
        self.postMessage({ type: "result", output, errors });
      } catch (error) {
        self.postMessage({ type: "result", output, errors: cap(errors, String(error)) });
      }
    } catch {
      self.postMessage({ type: "unavailable" });
    }
  };
`;

const frameSource = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: https://cdn.jsdelivr.net; worker-src blob:; connect-src https://cdn.jsdelivr.net; base-uri 'none'; form-action 'none'">
<script>
  let started = false;
  window.addEventListener("message", event => {
    if (event.source !== parent || started || event.data?.type !== "run") return;
    started = true;
    let worker;
    let url;
    const send = payload => parent.postMessage(payload, "*");
    try {
      url = URL.createObjectURL(new Blob([${JSON.stringify(workerSource)}], { type: "text/javascript" }));
      worker = new Worker(url);
      worker.onmessage = event => {
        send(event.data);
        if (event.data.type !== "running") { worker.terminate(); URL.revokeObjectURL(url); }
      };
      worker.onerror = () => { send({type:"unavailable"}); worker.terminate(); URL.revokeObjectURL(url); };
      worker.postMessage({ code: event.data.code });
    } catch {
      send({type:"unavailable"});
      if (worker) worker.terminate();
      if (url) URL.revokeObjectURL(url);
    }
    window.addEventListener("message", e => {
      if (e.source === parent && e.data?.type === "stop" && worker) { worker.terminate(); URL.revokeObjectURL(url); }
    });
  });
  parent.postMessage({type:"ready"}, "*");
</script>`;

export function runBrowserPython(code) {
  return new Promise((resolve, reject) => {
    if (typeof code !== "string" || !code.trim() || code.length > 50000) {
      reject(new Error("Enter code of 1–50000 characters."));
      return;
    }
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.hidden = true;
    frame.setAttribute("title", "Isolated Python runner");
    let timer;
    let done = false;
    const finish = (error, result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      frame.contentWindow?.postMessage({type:"stop"}, "*");
      frame.remove();
      if (error) reject(error);
      else resolve(result);
    };
    const receive = event => {
      if (event.source !== frame.contentWindow || event.origin !== "null") return;
      const payload = event.data;
      if (payload?.type === "ready") frame.contentWindow.postMessage({type:"run", code}, "*");
      else if (payload?.type === "running") {
        clearTimeout(timer);
        timer = setTimeout(() => finish(null, {errors:"Execution stopped: exceeded 5 seconds.",output:""}), 5000);
      } else if (payload?.type === "result") finish(null, {output: String(payload.output || "").slice(0,65536), errors: String(payload.errors || "").slice(0,65536)});
      else if (payload?.type === "unavailable") finish(new Error("Browser Python runtime unavailable."));
    };
    window.addEventListener("message", receive);
    timer = setTimeout(() => finish(new Error("Browser Python runtime loading timed out.")), 35000);
    frame.srcdoc = frameSource;
    document.body.appendChild(frame);
  });
}
