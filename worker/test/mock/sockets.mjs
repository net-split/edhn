export const LINES = [
 "# aprsc 2.1.4 test",
 // Segelflugzeug mit echter DDB-Kennung (000000 = OY-XEL laut DDB)
 "FLR000000>OGFLR,qAS,Neumuenster:/{T}h5405.10N/00955.20E'120/048/A=003000 !W35! id06000000 +250fpm -12.0rot",
 // Schleppflugzeug unbekannt
 "FLR123ABC>OGFLR,qAS,Neumuenster:/{T}h5404.80N/00956.40E'076/065/A=000900 id0A123ABC +500fpm +0.0rot",
 // No-Track -> muss fehlen
 "FLR999999>OGFLR,qAS,Neumuenster:/{T}h5404.80N/00956.40E'076/065/A=000900 id46999999 +0fpm",
 // Empfänger -> ignorieren
 "Neumuenst>OGNSDR,TCPIP*,qAC,GLIDERN2:/{T}h5404.72NI00956.43E&/A=000072",
];
let override = null;
export function setLines(lines) { override = lines; }
export function connect() {
  const now = new Date(); const t = [now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds()].map(n=>String(n).padStart(2,"0")).join("");
  const data = (override || LINES).map(l=>l.replace("{T}", t)).join("\r\n") + "\r\n";
  let sent = false;
  return {
    writable: new WritableStream({ write(c){ globalThis.__login = new TextDecoder().decode(c); } }),
    readable: new ReadableStream({ pull(ctrl){ if(!sent){ sent=true; ctrl.enqueue(new TextEncoder().encode(data)); } else return new Promise(()=>{}); } }),
    close: async()=>{},
  };
}
