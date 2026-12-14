/* Preços nas redes de SP, pesquisados pelos servidores do Google (sem precisar do computador).
   Abrir: <URL do app da Web>?q=chester   ·   JSON: ?q=chester&f=json */
const CEP = '05713460';
const UA = {'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'Accept-Language': 'pt-BR,pt;q=0.9'};
const VTEX = {
  'Atacadão': 'https://www.atacadao.com.br',
  'Swift': 'https://www.swift.com.br',
  'Oba Hortifruti': 'https://www.obahortifruti.com.br',
  'Carrefour': 'https://mercado.carrefour.com.br',
  "Sam's Club": 'https://www.samsclub.com.br',
  'Mambo': 'https://www.mambo.com.br',
  'Giga Atacado': 'https://www.giga.com.vc'
};
/* endereço da API quando o site bloqueia o Google (o Carrefour dá 503; o domínio interno da VTEX responde) */
const API = {'Carrefour': 'https://carrefourbrfood.vtexcommercestable.com.br'};
function api(m) { return API[m] || VTEX[m]; }
const PAGINAS = {
  'Tenda Atacado': t => 'https://www.tendaatacado.com.br/busca?q=' + enc(t),
  'Sonda': t => 'https://www.sondadelivery.com.br/delivery/busca/' + enc(t),
  'Nagumo': t => 'https://www.nagumo.com.br/busca?q=' + enc(t)
};
/* Pão de Açúcar e Extra: a busca do site usa esta API; loja = unidade de SP (pode precisar de ajuste) */
const GPA = {'Pão de Açúcar': {sigla: 'pa', loja: 461, site: 'https://www.paodeacucar.com/busca?terms='}, 'Extra Mercado': {sigla: 'ex', loja: 483, site: 'https://www.extramercado.com.br/busca?terms='}};
const SHOPIFY = {'St Marche': 'https://www.marche.com.br'};
function enc(t) { return encodeURIComponent(t); }

function doGet(e) {
  const q = String((e && e.parameter && e.parameter.q) || '').trim().slice(0, 80);
  const cod = String((e && e.parameter && e.parameter.cod) || '').replace(/\D/g, '');
  const r = /^\d{8,14}$/.test(cod) ? pesquisaCodigo(cod, q) : q ? pesquisa(q) : {q: '', redes: [], falhas: []};
  if (e && e.parameter && e.parameter.f === 'json')
    return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
  return HtmlService.createHtmlOutput(pagina(r)).setTitle('Preços: ' + q)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* região de entrega do CEP em cada loja VTEX (sem ela, Swift e Carrefour mostram tudo indisponível) */
function regioes() {
  const c = CacheService.getScriptCache(); const k = 'regs5' + CEP; const v = c.get(k); if (v) return JSON.parse(v);
  const ms = Object.keys(VTEX); const out = {};
  try {
    const rs = UrlFetchApp.fetchAll(ms.map(m => ({url: api(m) + '/api/checkout/pub/regions?country=BRA&postalCode=' + CEP, muteHttpExceptions: true, headers: UA})));
    rs.forEach((r, i) => { try { const j = JSON.parse(r.getContentText()); const id = j && j[0] && j[0].id; if (id) out[ms[i]] = id; } catch (_) {} });
  } catch (_) {}
  c.put(k, JSON.stringify(out), 21600); return out;
}

function pesquisa(q, semCache, marca) {
  const cache = CacheService.getScriptCache(); const ck = 'v14:q:' + norm(q) + (marca ? '|' + norm(marca) : '');
  const hit = semCache ? null : cache.get(ck); if (hit) return JSON.parse(hit);
  const reg = regioes();
  const pedidos = [], quem = [];
  Object.keys(VTEX).forEach(m => {
    let u = api(m) + '/api/io/_v/api/intelligent-search/product_search/?query=' + enc(q) + '&count=24';
    if (reg[m]) u += '&regionId=' + enc(reg[m]);
    pedidos.push({url: u, muteHttpExceptions: true, headers: UA}); quem.push([m, 'vtex']);
  });
  Object.keys(SHOPIFY).forEach(m => { pedidos.push({url: SHOPIFY[m] + '/search/suggest.json?q=' + enc(q) + '&resources[type]=product&resources[limit]=10', muteHttpExceptions: true, headers: UA}); quem.push([m, 'shopify']); });
  Object.keys(GPA).forEach(m => { pedidos.push({url: 'https://api.vendas.gpa.digital/' + GPA[m].sigla + '/search/search', method: 'post', contentType: 'application/json', payload: JSON.stringify({terms: q, page: 1, sortBy: 'relevance', resultsPerPage: 24, allowRedirect: true, storeId: GPA[m].loja, department: 'ecom', customerPlus: true, partner: 'linx'}), muteHttpExceptions: true, headers: UA}); quem.push([m, 'gpa']); });
  Object.keys(PAGINAS).forEach(m => { pedidos.push({url: PAGINAS[m](q), muteHttpExceptions: true, headers: UA}); quem.push([m, 'html']); });
  let resp = [];
  try { resp = UrlFetchApp.fetchAll(pedidos); } catch (err) { resp = pedidos.map(p => { try { return UrlFetchApp.fetch(p.url, p); } catch (_) { return null; } }); }
  const vazioVtex = r => { if (!r || r.getResponseCode() >= 400) return true; try { const j = JSON.parse(r.getContentText()); return Array.isArray(j) ? !j.length : !(j.products || []).length; } catch (_) { return true; } };
  const alternativas = m => [api(m) + '/api/io/_v/api/intelligent-search/product_search/?query=' + enc(q) + '&count=24',
    api(m) + '/api/catalog_system/pub/products/search?ft=' + enc(q) + '&_from=0&_to=23',
    api(m) + '/api/catalog_system/pub/products/search?ft=' + enc(q) + '&_from=0&_to=23&sc=1'];
  for (let rodada = 0; rodada < 3; rodada++) {
    const extra = [];
    resp.forEach((r, i) => { const [m, tipo] = quem[i]; if (!/^vtex/.test(tipo) || !vazioVtex(r)) return; extra.push([i, {url: alternativas(m)[rodada], muteHttpExceptions: true, headers: UA}]); });
    if (!extra.length) break;
    try { UrlFetchApp.fetchAll(extra.map(e => e[1])).forEach((r, j) => { const i = extra[j][0]; if (!vazioVtex(r)) { resp[i] = r; quem[i] = [quem[i][0], /catalog_system/.test(extra[j][1].url) ? 'vtexAntigo' : 'vtex']; } }); } catch (_) {}
  }
  const redes = [], falhas = [];
  resp.forEach((r, i) => {
    const [m, tipo] = quem[i];
    let prods = [];
    try {
      if (r && r.getResponseCode() < 400) {
        const tx = r.getContentText();
        prods = tipo === 'vtexAntigo' ? lerVtexAntigo(tx, VTEX[m]) : tipo === 'vtex' ? lerVtex(tx, VTEX[m]) : tipo === 'shopify' ? lerShopify(tx, SHOPIFY[m]) : tipo === 'gpa' ? lerJson(JSON.parse(tx), q) : lerHtml(tx, q);
      }
    } catch (_) {}
    prods = filtra(q, prods); if (marca) { const mk = norm(marca).split(' ')[0]; if (mk.length >= 3) prods = prods.filter(p => norm(p.nome).indexOf(mk) >= 0); }
    if (prods.length) redes.push({m: m, link: /^vtex/.test(tipo) ? (m === 'Swift' ? VTEX[m] + '/' + enc(q) + '?_q=' + enc(q) + '&map=ft' : VTEX[m] + '/s?q=' + enc(q)) : tipo === 'shopify' ? SHOPIFY[m] + '/search?q=' + enc(q) : tipo === 'gpa' ? GPA[m].site + enc(q) : pedidos[i].url, prods: prods.slice(0, 6)});
    else falhas.push(m);
  });
  const out = {q: q, data: Date.now(), redes: ordena(redes), falhas: falhas};
  try { cache.put(ck, JSON.stringify(out), 1800); } catch (_) {}
  return out;
}

function lerVtex(tx, base) {
  const j = JSON.parse(tx); const out = [];
  (j.products || []).forEach(p => {
    let preco = p.priceRange && p.priceRange.sellingPrice && p.priceRange.sellingPrice.lowPrice;
    const it = (p.items || [])[0]; const of = it && it.sellers && it.sellers[0] && it.sellers[0].commertialOffer;
    if (!(preco > 0) && of) preco = of.Price;
    if (!(preco > 0)) return;
    const nome = String(p.productName || '');
    const pv = porKg(nome) || (it && it.measurementUnit === 'kg' && it.unitMultiplier < 1);
    const t = pv ? {q: 1000, u: 'g'} : tam(nome);
    const eans = (p.items || []).map(i => String(i.ean || '')).filter(Boolean);
    out.push({nome: nome + (pv ? ' (preço por kg)' : ''), preco: preco, t: t, porUn: t ? preco / t.q : null, link: p.link ? base + p.link : '', indisp: !!(of && of.AvailableQuantity === 0), eans: eans, marca: String(p.brand || '')});
  });
  const disp = out.filter(x => !x.indisp);
  return disp.length ? disp : out.map(x => Object.assign(x, {nome: x.nome + ' (sem estoque na região)'}));
}
function lerShopify(tx, base) {
  const j = JSON.parse(tx); const ps = (((j.resources || {}).results || {}).products) || [];
  return ps.map(p => { const preco = parseFloat(p.price); const pk = porKg(p.title); const t = pk ? {q: 1000, u: 'g'} : tam(p.title); return {nome: p.title, preco: preco, t: t, porUn: t && preco > 0 ? preco / t.q : null, link: p.url ? base + p.url : ''}; }).filter(p => p.preco > 0);
}
/* pesquisa pelo código de barras: 1) as lojas VTEX acham o produto exato pelo EAN;
   2) com o nome e a marca de lá, pesquisa as outras redes exigindo a marca */
function pesquisaCodigo(cod, qDigitado) {
  const cache = CacheService.getScriptCache(); const ck = 'v14:c:' + cod; const hit = cache.get(ck); if (hit) return JSON.parse(hit);
  const reg = regioes(); const ms = Object.keys(VTEX);
  let rs = [];
  try { rs = UrlFetchApp.fetchAll(ms.map(m => ({url: api(m) + '/api/io/_v/api/intelligent-search/product_search/?query=' + cod + '&count=6' + (reg[m] ? '&regionId=' + enc(reg[m]) : ''), muteHttpExceptions: true, headers: UA}))); } catch (_) {}
  const exatas = {}; let nome = '', marca = '';
  rs.forEach((r, i) => { try { if (!r || r.getResponseCode() >= 400) return; const ps = lerVtex(r.getContentText(), VTEX[ms[i]]).filter(p => p.eans.indexOf(cod) >= 0 || p.eans.some(e => e.replace(/^0+/, '') === cod.replace(/^0+/, '')));
    if (ps.length) { exatas[ms[i]] = ps; if (!nome) nome = ps[0].nome.replace(/ \((preço por kg|sem estoque na região)\)/g, '');
      /* marca só vale se aparecer no nome (a Swift, por exemplo, põe "Swift" como marca de tudo) */
      if (!marca) ps.forEach(p => { const mk = norm(p.marca).split(' ')[0]; if (!marca && mk.length >= 3 && norm(p.nome).indexOf(mk) >= 0) marca = p.marca; }); } } catch (_) {} });
  const q = nome || qDigitado || '';
  /* nome curto: tira palavras de categoria que cada rede escreve de um jeito (wafer, chocolate, biscoito...) */
  const GEN = /^(wafer|chocolate|chocolates|biscoito|biscoitos|bolacha|bolachas|recheado|recheada|tradicional|original|sabor|pacote|caixa|lata|garrafa|pet|unidade|unidades|embalagem|pote|refil|sache|sachê|com|de|da|do|das|dos|e|em|ao|para)$/i;
  const tt = tam(q); const tamTxt = tt ? (tt.u === 'un' ? tt.q + ' un' : tt.q >= 1000 ? (tt.q / 1000) + (tt.u === 'g' ? 'kg' : 'l') : tt.q + (tt.u === 'g' ? 'g' : 'ml')) : '';
  const ws = q.replace(/\b\d+(?:[.,]\d+)?\s*(kg|g|gr|l|lt|ml|un|unid|unidades)\b/gi, ' ').split(/\s+/).filter(w => w && !GEN.test(w) && norm(w).length >= 3);
  const q2 = (ws.slice(0, 4).join(' ') + ' ' + tamTxt).trim();
  let r = q2 ? pesquisa(q2, true, marca) : {q: '', redes: [], falhas: []};
  /* variante (zero, diet, light, sem lactose...) tem que bater com o produto do código */
  const VAR = ['zero', 'diet', 'light', 'sem acucar', 'sem lactose', 'zero lactose', 'integral', 'desnatado', 'semidesnatado', 'sem gluten'];
  const vs = n => { const t = ' ' + norm(n) + ' '; return VAR.filter(v => t.indexOf(' ' + v + ' ') >= 0).sort().join('|'); };
  const ref = nome ? vs(nome) : null;
  const outras = r.redes.filter(x => !exatas[x.m]).map(x => ref === null ? x : Object.assign({}, x, {prods: (x.prods || []).filter(p => vs(p.nome) === ref)})).filter(x => (x.prods || []).length);
  const redes = Object.keys(exatas).map(m => ({m: m, link: m === 'Swift' ? VTEX[m] + '/' + cod + '?_q=' + cod + '&map=ft' : VTEX[m] + '/s?q=' + cod, prods: exatas[m].slice(0, 3), exato: true}))
    .concat(outras);
  const out = {q: q, cod: cod, nome: nome, marca: marca, data: Date.now(), redes: ordena(redes), falhas: r.falhas.filter(m => !exatas[m])};
  try { cache.put(ck, JSON.stringify(out), 1800); } catch (_) {}
  return out;
}
function lerVtexAntigo(tx, base) {
  return (JSON.parse(tx) || []).map(p => { const it = (p.items || [])[0]; const of = it && it.sellers && it.sellers[0] && it.sellers[0].commertialOffer; const preco = of && of.Price; const nome = String(p.productName || ''); const pk = porKg(nome); const t = pk ? {q: 1000, u: 'g'} : tam(nome);
    return {nome: nome + (pk ? ' (preço por kg)' : ''), preco: preco, t: t, porUn: t && preco > 0 ? preco / t.q : null, link: p.link || ''}; }).filter(p => p.preco > 0);
}
/* anda por qualquer JSON e junta objetos que têm nome + preço */
function lerJson(obj, q) {
  const ws = palavras(q); const out = []; const vistos = {};
  const numero = v => { if (typeof v === 'number') return v; if (typeof v === 'string' && /^\s*(R\$\s*)?\d+([.,]\d{1,2})?\s*$/.test(v)) return parseFloat(v.replace(/R\$\s*/, '').replace(',', '.')); return NaN; };
  const precoDe = o => { let b = NaN; Object.keys(o).forEach(k => { if (!/pre[cç]o|price|valor|amount/i.test(k) || /list|old|from|original|max|high|antes|de$|regular|unit.*measure/i.test(k)) return; const v = o[k]; let n = numero(v);
      if (isNaN(n) && v && typeof v === 'object') Object.keys(v).forEach(k2 => { if (/list|old|from|original|max|high/i.test(k2)) return; const n2 = numero(v[k2]); if (n2 > 0 && (isNaN(n) || n2 < n)) n = n2; });
      if (n > 0 && (isNaN(b) || n < b)) b = n; }); return b; };
  const anda = (o, d) => { if (!o || typeof o !== 'object' || d > 14 || out.length > 60) return; if (Array.isArray(o)) { o.forEach(x => anda(x, d + 1)); return; }
    const nome = ['name', 'productName', 'nome', 'title', 'displayName'].map(k => o[k]).find(v => typeof v === 'string' && v.length >= 6 && v.length <= 160);
    if (nome && ws.every(w => norm(nome).indexOf(w) >= 0)) { const pr = precoDe(o); if (pr > 0 && pr < 5000 && !vistos[nome]) { vistos[nome] = 1; const pk = porKg(nome); const t = pk ? {q: 1000, u: 'g'} : tam(nome); out.push({nome: nome + (pk ? ' (preço por kg)' : ''), preco: pr, t: t, porUn: t ? pr / t.q : null, link: typeof o.url === 'string' ? o.url : ''}); } }
    Object.keys(o).forEach(k => anda(o[k], d + 1)); };
  anda(obj, 0); return out;
}
function palavras(q) { return norm(q.replace(/\b\d+(?:[.,]\d+)?\s*(kg|g|gr|l|lt|ml|un)\b/gi, '')).split(' ').filter(w => w.length >= 3 && !/\d/.test(w)).map(w => w.replace(/s$/, '')); }
/* páginas comuns: procura dados de produto (JSON-LD ou JSON embutido) com nome e preço */
function lerHtml(tx, q) {
  tx = String(tx); let out = [];
  const nag = lerNagumo(tx); if (nag) return nag;
  const son = lerSonda(tx); if (son) return son;
  const blocos = []; let m; const re = /<script[^>]*(?:application\/(?:ld\+)?json|__NEXT_DATA__)[^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = re.exec(tx))) blocos.push(m[1]);
  blocos.forEach(b => { try { out = out.concat(lerJson(JSON.parse(b), q)); } catch (_) {} });
  if (out.length) return out;
  /* texto da página: linha com o nome do produto e o primeiro "R$" logo depois */
  const ws = palavras(q);
  const linhas = tx.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, '\n').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#(\d+);/g, (a, n) => String.fromCharCode(+n)).replace(/&[a-z]+;/gi, ' ')
    .split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const vistos = {};
  for (let i = 0; i < linhas.length && out.length < 40; i++) {
    const l = linhas[i]; if (l.length < 6 || l.length > 160 || /R\$/.test(l) || !ws.every(w => norm(l).indexOf(w) >= 0) || vistos[l]) continue;
    for (let k = i + 1; k < Math.min(linhas.length, i + 12); k++) {
      if (ws.every(w => norm(linhas[k]).indexOf(w) >= 0) && !/R\$/.test(linhas[k])) break;
      const pm = linhas[k].match(/R\$\s*(\d{1,4}(?:\.\d{3})*,\d{2})/); if (!pm) continue;
      let preco = parseFloat(pm[1].replace(/\./g, '').replace(',', '.'));
      const pr2 = (linhas[k + 1] || '').match(/^R\$\s*(\d{1,4}(?:\.\d{3})*,\d{2})$/); if (pr2) { const p2 = parseFloat(pr2[1].replace(/\./g, '').replace(',', '.')); if (p2 > 0 && p2 < preco) preco = p2; }
      const pk = porKg(l) || /\/\s*kg/i.test(linhas[k]); const t = pk ? {q: 1000, u: 'g'} : tam(l);
      vistos[l] = 1; out.push({nome: l + (pk ? ' (preço por kg)' : ''), preco: preco, t: t, porUn: t ? preco / t.q : null, link: ''}); break;
    }
  }
  return out;
}
/* Nagumo: os produtos vêm em JSON dentro do atributo products="..." de <search-card-grid> */
const ENT = {aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', atilde: 'ã', otilde: 'õ', acirc: 'â', ecirc: 'ê', ocirc: 'ô', ccedil: 'ç', agrave: 'à', Aacute: 'Á', Eacute: 'É', Ccedil: 'Ç', Atilde: 'Ã', nbsp: ' '};
function desHtml(t) { return String(t).replace(/&([a-zA-Z]+);/g, (a, n) => n === 'amp' || n === 'quot' || n === 'lt' || n === 'gt' ? a : ENT[n] || a).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (a, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&'); }
function lerNagumo(tx) {
  const m = tx.match(/<search-card-grid[^>]*?\sproducts="([^"]*)"/); if (!m) return null;
  let a = []; try { a = JSON.parse(desHtml(m[1])); } catch (_) { return null; }
  return a.map(p => { const s = p.price && p.price.sales; const preco = s && s.value; const nome = desHtml(String(p.productName || '')); const pk = !!p.weighable || porKg(nome);
    const t = pk ? {q: 1000, u: 'g'} : tam(nome);
    return {nome: nome + (pk ? ' (preço por kg)' : '') + (p.available === false ? ' (sem estoque)' : ''), preco: preco, t: t, porUn: t && preco > 0 ? preco / t.q : null, link: p.productShowFullUrl ? (/^http/.test(p.productShowFullUrl) ? '' : 'https://www.nagumo.com.br') + p.productShowFullUrl : '', indisp: p.available === false}; })
    .filter(p => p.preco > 0).filter((p, i, a) => !p.indisp || !a.some(x => !x.indisp));
}
/* Sonda: página ASP.NET com <span ...lblTitulo class="tit">nome</span> ... <span ...lblValorPor>80,94</span> */
function lerSonda(tx) {
  if (tx.indexOf('lblTitulo') < 0) return null;
  const out = [];
  tx.split('lblTitulo"').slice(1).forEach(ch => { if (out.length >= 40) return; const n = ch.match(/^[^>]*>([^<]+)</); const v = ch.match(/lblValorPor"[^>]*>\s*([\d.]+,\d{2})/); if (!n || !v) return;
    const nome = desHtml(n[1]).replace(/\s+/g, ' ').trim(); const preco = parseFloat(v[1].replace(/\./g, '').replace(',', '.')); const pk = porKg(nome); const t = pk ? {q: 1000, u: 'g'} : tam(nome);
    out.push({nome: nome, preco: preco, t: t, porUn: t && preco > 0 ? preco / t.q : null, link: ''}); });
  return out.length ? out : null;
}
function porKg(nome) { return /\bde\s*\d+(?:[.,]\d+)?\s*kg\s*a\s*\d+(?:[.,]\d+)?\s*kg\b|pre[cç]o por (quilo|kg)|peso vari[aá]vel|\bpor kg\b|\(kg\)/i.test(String(nome)); }
function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); }
function tam(nome) {
  const s = String(nome);
  let m = s.match(/(\d+(?:[.,]\d+)?)\s*(kg|kilos?|g|gr|l|lt|litros?|ml)\b/i);
  if (m) { let q = parseFloat(m[1].replace(',', '.')); const u = m[2].toLowerCase(); const liq = /^(l|lt|litros?|ml)$/.test(u); if (['g', 'gr', 'ml'].indexOf(u) < 0) q *= 1000; return q > 0 ? {q: q, u: liq ? 'ml' : 'g'} : null; }
  m = s.match(/(\d+)\s*(un|und|unid|unidades)\b/i); if (m) return {q: +m[1], u: 'un'};
  if (/d[uú]zia/i.test(s)) return {q: 12, u: 'un'};
  if (/\bkg\b|\bquilo\b/i.test(s)) return {q: 1000, u: 'g'};
  return null;
}
/* palavras que indicam outro produto (derivado, outra carne, pronto); só valem se não estiverem no que foi pesquisado */
const OUTRO = /hamburg|burger|suin|porco|frango|cordeiro|ovino|linguic|\bling\b|macarr|instantane|lamen|miojo|salsich|espetinh|kibe|quibe|almondeg|empanad|nugget|sabor|aroma|tempero|temperad|molho|salgad|petisco|caldo|sopa|cozid|pronto|congelad[ao] pronto|marmita|refeic|lasanha|pizza|torta|recheio|recheado|recheada|sobrecoxa|desfiad|em cubos|iscas|tirinhas|\bkit\b|\bpack\b|racao|\bpet\b|snack|chips|biscoit|bolach|vegetal|plant|vegano|soja/;
function filtra(q, lista) {
  const ws = palavras(q); const nq = norm(q);
  let ok = lista.filter(x => { const n = norm(x.nome); return ws.every(w => n.indexOf(w) >= 0); });
  const limpo = ok.filter(x => { const ex = norm(x.nome).match(new RegExp(OUTRO.source, 'g')) || []; return !ex.some(e => nq.indexOf(e.trim()) < 0); });
  ok = limpo; /* só outra coisa (linguiça de chester, macarrão sabor picanha): melhor não mostrar a rede */
  /* o produto em si (termo entre as 3 primeiras palavras) vem antes de quem só cita o termo */
  const principal = x => { if (!ws.length) return 0; const i = norm(x.nome).split(' ').findIndex(w => w.indexOf(ws[0]) >= 0); return i < 0 ? 2 : i <= 1 ? 0 : i <= 3 ? 1 : 2; };
  const tt = tam(q); const mesmo = tt ? ok.filter(x => x.t && x.t.u === tt.u && Math.abs(x.t.q - tt.q) <= tt.q * 0.05) : []; if (mesmo.length) ok = mesmo;
  ok.forEach(x => { x.pri = principal(x); });
  return ok.sort((a, b) => a.pri - b.pri || ((a.porUn == null ? 1e9 : a.porUn) - (b.porUn == null ? 1e9 : b.porUn)) || a.preco - b.preco);
}
function corrigeKg(redes) {
  const todos = []; redes.forEach(r => r.prods.forEach(p => todos.push(p)));
  const med = a => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const anc = todos.filter(p => p.t && p.t.u === 'g' && p.t.q === 1000 && p.porUn != null).map(p => p.porUn);
  const ref = anc.length ? med(anc) : (todos.filter(p => p.porUn != null && p.t && p.t.u === 'g').length >= 3 ? med(todos.filter(p => p.porUn != null && p.t && p.t.u === 'g').map(p => p.porUn)) : null);
  todos.forEach(p => {
    if (!p.t || p.t.u !== 'g' || p.t.q <= 1000 || p.porUn == null) return;
    const kg = p.preco / 1000;
    const pelaRef = ref && p.porUn < ref * 0.45 && kg > ref * 0.45 && kg < ref * 2.5;
    const aprox = /aprox|peso vari|\bpe[cç]a\b|inteir|congelad|resfriad|bandeja/i.test(p.nome) && p.porUn * 1000 < 15 && p.preco >= 15;
    if (pelaRef || aprox) { p.t = {q: 1000, u: 'g'}; p.porUn = kg; p.nome += ' (preço por kg)'; }
  });
  redes.forEach(r => r.prods.sort((a, b) => (a.pri || 0) - (b.pri || 0) || ((a.porUn == null ? 1e9 : a.porUn) - (b.porUn == null ? 1e9 : b.porUn)) || a.preco - b.preco));
}
function ordena(redes) {
  corrigeKg(redes);
  const cont = {}; redes.forEach(r => { const u = (r.prods[0].t || {}).u || '?'; cont[u] = (cont[u] || 0) + 1; });
  const uP = Object.keys(cont).sort((a, b) => cont[b] - cont[a])[0];
  const k = r => { const b = r.prods[0]; return b.porUn != null && b.t && b.t.u === uP ? [0, b.porUn] : [1, b.preco]; };
  return redes.sort((a, b) => { const x = k(a), y = k(b); return x[0] - y[0] || x[1] - y[1]; });
}

function brl(v) { return 'R$ ' + Number(v).toFixed(2).replace('.', ','); }
function pu(p) { if (p.porUn == null) return brl(p.preco); return p.t.u === 'un' ? brl(p.porUn) + '/un' : brl(p.porUn * 1000) + (p.t.u === 'g' ? '/kg' : '/L'); }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])); }
function pagina(r) {
  const linhas = r.redes.map((x, i) => {
    const p = x.prods[0];
    const outras = x.prods.slice(1).map(o => `<div class="o"><span>${esc(o.nome)}</span><b>${esc(pu(o))}</b></div>`).join('');
    return `<div class="r${i === 0 ? ' b' : ''}"><span class="n">${i + 1}</span><div class="t"><a href="${esc(p.link || x.link)}">${esc(x.m)}</a><small>${esc(p.nome)}${p.porUn != null ? ' · ' + esc(brl(p.preco)) : ''}</small>${outras ? `<details><summary>mais ${x.prods.length - 1}</summary>${outras}</details>` : ''}</div><b class="v">${esc(pu(p))}</b></div>`;
  }).join('');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><style>
  :root{color-scheme:light dark}body{margin:0;font:16px/1.45 -apple-system,system-ui,sans-serif;background:light-dark(#f4f1e8,#121613);color:light-dark(#151a16,#eef2ec)}
  main{max-width:640px;margin:0 auto;padding:16px}h1{font-size:24px;margin:4px 0 12px}form{display:flex;gap:8px;margin-bottom:12px}
  input{flex:1;font-size:16px;padding:10px 14px;border-radius:99px;border:1px solid #9aa79d;background:inherit;color:inherit}button{font-size:16px;padding:10px 16px;border-radius:99px;border:0;background:#2f7d4f;color:#fff;font-weight:600}
  .r{display:flex;gap:10px;align-items:flex-start;padding:12px;border:1px solid light-dark(#dcdfd4,#323a34);border-radius:14px;margin-bottom:8px;background:light-dark(#fffdf7,#1b1f1c)}
  .b{border-color:#2f7d4f;background:light-dark(#e6f2ea,#173d27)}.n{width:24px;height:24px;border-radius:99px;background:light-dark(#eceadf,#2a302b);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;flex:none}
  .t{flex:1;min-width:0;display:flex;flex-direction:column}.t a{font-weight:700;color:inherit}.t small{color:light-dark(#5d675f,#9aa79d);font-size:13px}.v{white-space:nowrap;font-size:17px}.b .v{color:light-dark(#2f7d4f,#6fd39a)}
  details{font-size:13px;margin-top:4px}.o{display:flex;justify-content:space-between;gap:8px;padding:3px 0}.f{font-size:13px;color:light-dark(#5d675f,#9aa79d)}
  </style></head><body><main><h1>Preços nas redes</h1><form method="get" action="${esc(ScriptApp.getService().getUrl())}" target="_top"><input name="q" value="${esc(r.q)}" placeholder="ex.: chester" enterkeyhint="search"><button>Pesquisar</button></form>
  ${r.q ? (linhas || `<p>Não achei "${esc(r.q)}" nas redes.</p>`) + `<p class="f">Ordenado pelo preço por kg/litro/unidade. Toque no nome da rede para abrir o produto.${r.falhas.length ? ' Sem resultado: ' + esc(r.falhas.join(', ')) + '.' : ''} Pesquisado às ${esc(Utilities.formatDate(new Date(r.data), 'America/Sao_Paulo', 'HH:mm'))}.</p>` : ''}
  </main></body></html>`;
}
/* para testar no editor: escolha "teste" e clique em Executar; veja o resultado em Registro de execução */
function teste() { const r = pesquisa('chester', true); Logger.log(r.redes.map(x => x.m + ': ' + x.prods[0].nome + ' ' + pu(x.prods[0])).join('\n') + '\nSem resultado: ' + r.falhas.join(', ')); }

/* se alguma rede não responde: escolha "diagnostico" e Executar; mostra o que cada site devolveu */
function diagnostico(q) {
  q = q || 'chester'; const reg = regioes(); Logger.log('Regiões: ' + JSON.stringify(reg));
  const lista = Object.keys(VTEX).map(m => [m, api(m) + '/api/io/_v/api/intelligent-search/product_search/?query=' + q + '&count=3' + (reg[m] ? '&regionId=' + reg[m] : ''), null])
    .concat(Object.keys(GPA).map(m => [m, 'https://api.vendas.gpa.digital/' + GPA[m].sigla + '/search/search', {terms: q, page: 1, sortBy: 'relevance', resultsPerPage: 3, allowRedirect: true, storeId: GPA[m].loja, department: 'ecom', customerPlus: true, partner: 'linx'}]))
    .concat(Object.keys(PAGINAS).map(m => [m, PAGINAS[m](q), null]));
  lista.forEach(([m, u, body]) => {
    try { const r = UrlFetchApp.fetch(u, body ? {method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true, headers: UA} : {muteHttpExceptions: true, headers: UA});
      const tx = r.getContentText(); let lidos = []; try { lidos = VTEX[m] ? lerVtex(tx, VTEX[m]) : GPA[m] ? lerJson(JSON.parse(tx), q) : lerHtml(tx, q); } catch (e) { lidos = []; }
      Logger.log(m + ' → li ' + lidos.length + ' produtos' + (lidos[0] ? ' (1º: ' + lidos[0].nome + ' ' + brl(lidos[0].preco) + ')' : '') + ' · HTTP ' + r.getResponseCode() + ', ' + tx.length + ' letras, ' + (tx.match(/chester/gi) || []).length + ' vezes "chester": ' + tx.replace(/\s+/g, ' ').slice(0, 160)); }
    catch (e) { Logger.log(m + ' → erro: ' + e); }
  });
}

/* a Swift vende carnes; para ver se ela responde, rode este */
function diagnosticoPicanha() { diagnostico('picanha'); }

/* Sonda e Nagumo: mostra trechos da página perto do produto e do preço, para ajustar a leitura */
function diagnosticoHtml() {
  ['Sonda', 'Nagumo'].forEach(m => {
    let tx = '';
    try { const r = UrlFetchApp.fetch(PAGINAS[m]('chester'), {muteHttpExceptions: true, headers: UA}); tx = r.getContentText(); Logger.log('===== ' + m + ': HTTP ' + r.getResponseCode() + ', ' + tx.length + ' letras'); }
    catch (e) { Logger.log(m + ' erro: ' + e); return; }
    const corpo = tx.indexOf('<body') >= 0 ? tx.slice(tx.indexOf('<body')) : tx;
    const limpa = t => t.replace(/\s+/g, ' ');
    const trecho = (rot, i) => { if (i < 0) { Logger.log(m + ' · ' + rot + ': não achei'); return; } const a = Math.max(0, i - 250), b = Math.min(corpo.length, i + 350); Logger.log(m + ' · ' + rot + ' (posição ' + i + '): ' + limpa(corpo.slice(a, b))); };
    const ch = corpo.search(/chester/i);
    trecho('1º chester', ch);
    trecho('1º R$ depois do chester', ch >= 0 ? corpo.indexOf('R$', ch) : -1);
    trecho('1º "price/preco" depois do chester', ch >= 0 ? (() => { const k = corpo.slice(ch).search(/pric|preco|preço|valor/i); return k < 0 ? -1 : ch + k; })() : -1);
    const n2 = ch >= 0 ? corpo.slice(ch + 2000).search(/chester/i) : -1; trecho('chester seguinte', n2 < 0 ? -1 : ch + 2000 + n2);
    const js = (tx.match(/<script[^>]*>[\s\S]{0,40}(products|produtos|itemList|dataLayer|window\.__)/i) || [])[0]; Logger.log(m + ' · script com dados: ' + (js ? limpa(js).slice(0, 200) : 'nenhum'));
    Logger.log(m + ' · contagens: R$=' + (corpo.match(/R\$/g) || []).length + ', "price"=' + (corpo.match(/price/gi) || []).length + ', ld+json=' + (tx.match(/ld\+json/g) || []).length + ', data-produto=' + (corpo.match(/data-(product|produto|sku|gtm)/gi) || []).length);
  });
}
