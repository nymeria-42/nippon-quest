// Service worker do Nippon Quest: o guia abre na hora, mesmo sem internet, a partir da cópia
// guardada no celular. Em segundo plano ele só pergunta ao site se o guia mudou (pelo ETag):
// se não mudou, a resposta é minúscula e o 1,7 MB não é baixado de novo, o que poupa os
// créditos do Netlify. Se mudou, baixa a versão nova uma vez e avisa a página.
const CACHE = 'nq-v1';   // (o nome fica o mesmo: trocar apagaria a cópia guardada nos celulares)
const GUIA = new URL('./', self.location).href;
const FIXOS = ['manifest.json', 'icon-192.png', 'icon-512.png', 'icon-maskable.png'].map(f => new URL(f, self.location).href);
// O código do Firebase (álbum e sincronização) tem a versão no endereço, então pode ficar guardado
const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/';

self.addEventListener('install', e => {
    e.waitUntil(caches.open(CACHE).then(c => c.addAll([GUIA, ...FIXOS])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
    e.waitUntil(
        caches.keys()
            .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', e => {
    const req = e.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (req.mode === 'navigate' && url.origin === self.location.origin) {
        e.respondWith(abrirGuia(e));
    } else if (FIXOS.includes(url.origin + url.pathname)) {
        e.respondWith(caches.match(url.origin + url.pathname).then(r => r || fetch(req)));
    } else if (req.url.startsWith(FIREBASE_SDK)) {
        e.respondWith(guardarDeVez(req));
    }
    // O resto (Firestore, mapas, tradutor, clima, câmbio) vai direto pra internet
});

async function abrirGuia(e) {
    const cache = await caches.open(CACHE);
    const guardado = await cache.match(GUIA);
    if (!guardado) {
        const resp = await fetch(GUIA, { cache: 'no-store' });
        if (resp.ok) await cache.put(GUIA, resp.clone());
        return resp;
    }
    e.waitUntil(conferirVersao(cache, guardado));
    return guardado;
}

let conferindo = null;
function conferirVersao(cache, guardado) {
    if (conferindo) return conferindo;
    conferindo = (async () => {
        try {
            const etag = guardado.headers.get('ETag');
            const resp = await fetch(GUIA, { cache: 'no-store', headers: etag ? { 'If-None-Match': etag } : {} });
            if (resp.status !== 200) return;   // 304: o guia não mudou
            const novoEtag = resp.headers.get('ETag');
            if (etag && novoEtag && novoEtag === etag) return;
            // Logo depois de um deploy, servidores diferentes do Netlify ainda entregam versões
            // diferentes por alguns minutos: só fica com a resposta se ela for mais nova que a guardada
            // (a cópia é lida de novo do cache: a "guardado" já foi entregue à página e não dá pra reler)
            const [novo, atual] = await Promise.all([versaoDe(resp.clone()), cache.match(GUIA).then(r => r && versaoDe(r))]);
            if (novo && atual && novo <= atual) return;
            await cache.put(GUIA, resp);
            const abas = await self.clients.matchAll({ type: 'window' });
            abas.forEach(c => c.postMessage({ tipo: 'nova-versao' }));
        } catch (err) {
            // sem internet: fica a cópia guardada
        } finally {
            conferindo = null;
        }
    })();
    return conferindo;
}

// Lê o <meta name="nq-versao"> gravado pelo deploy (AAAAMMDDhhmmss); sem ele, vale só o ETag
async function versaoDe(resp) {
    const m = (await resp.text()).slice(0, 4000).match(/name="nq-versao" content="(\d{14})"/);
    return m ? m[1] : null;
}

async function guardarDeVez(req) {
    const cache = await caches.open(CACHE);
    const guardado = await cache.match(req);
    if (guardado) return guardado;
    const resp = await fetch(req);
    if (resp.ok) cache.put(req, resp.clone());
    return resp;
}
