// PHOTO PRINT — Worker revisado. Configuração e migração em ../LEIA-ME.md.
const formatos = new Set(['POLAROID', 'TIRINHA', '10X15H', '10X15V']);
const enc = new TextEncoder();
const dec = new TextDecoder();
const fail = (status, message) => Object.assign(new Error(message), { status });
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
});
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768)
    s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64(s) {
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}
async function signingKey(env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw fail(503, 'Autenticação não configurada.');
  return crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function sign(env, claims, seconds) {
  const body = b64(enc.encode(JSON.stringify({ ...claims, exp: Math.floor(Date.now()/1000) + seconds, iss: 'photoprint' })));
  const sig = await crypto.subtle.sign('HMAC', await signingKey(env), enc.encode(body));
  return body + '.' + b64(new Uint8Array(sig));
}
async function verify(env, token, kind) {
  if (!token || token.length > 4096) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const valid = await crypto.subtle.verify('HMAC', await signingKey(env), unb64(parts[1]), enc.encode(parts[0]));
    if (!valid) return null;
    const p = JSON.parse(dec.decode(unb64(parts[0])));
    return p.iss === 'photoprint' && p.kind === kind && Number.isInteger(p.exp) && p.exp > Date.now()/1000 ? p : null;
  } catch { return null; }
}
async function equalSecret(a, b) {
  const digest = x => crypto.subtle.digest('SHA-256', enc.encode(x));
  const [x,y] = await Promise.all([digest(String(a)), digest(String(b))]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let diff = 0; for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i];
  return diff === 0;
}
function idOf(value) {
  const s = String(value ?? '');
  if (!/^[1-9]\d{0,14}$/.test(s) || !Number.isSafeInteger(Number(s))) throw fail(400, 'ID inválido.');
  return Number(s);
}
function frameFormat(value) {
  const f = String(value || '10X15V').toUpperCase();
  if (!formatos.has(f)) throw fail(400, 'Formato inválido.');
  return f;
}
function eventData(b) {
  const nome = String(b.nome || '').trim(), data = String(b.data || '');
  if (!nome || nome.length > 120 || !/^\d{4}-\d{2}-\d{2}$/.test(data) ||
      !Number.isFinite(Date.parse(data)) || new Date(data).toISOString().slice(0,10) !== data)
    throw fail(400, 'Nome e data válidos são obrigatórios.');
  const cor = b.cor || '#39ff14';
  if (!/^#[0-9a-f]{6}$/i.test(cor)) throw fail(400, 'Cor inválida.');
  const extras = Number(b.copiasExtras ?? 0);
  if (!Number.isInteger(extras) || extras < 0 || extras > 10) throw fail(400, 'Cópias extras inválidas.');
  return { nome, data, formato: frameFormat(b.formato), livro: b.livro === true || b.livro === 1 ? 1 : 0, cor, extras };
}
function photoKey(key) {
  return typeof key === 'string' && /^eventos\/[1-9]\d{0,14}\/fotos\/(?:foto_)?\d{10,16}(?:_\d{1,2}c)?(?:_guestbook)?\.jpg$/.test(key);
}
async function allObjects(env, prefix) {
  const objects = []; let cursor;
  do {
    const page = await env.MY_BUCKET.list({ prefix, ...(cursor ? { cursor } : {}) });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
    if (page.truncated && !cursor) throw fail(502, 'Paginação do armazenamento incompleta.');
  } while (cursor);
  return objects;
}
async function deleteObjects(env, prefix) {
  const objects = await allObjects(env, prefix);
  for (let i = 0; i < objects.length; i += 100)
    await env.MY_BUCKET.delete(objects.slice(i, i + 100).map(o => o.key));
}
async function active(env) {
  return env.DB.prepare('SELECT * FROM eventos WHERE ativo = 1 ORDER BY id DESC LIMIT 1').first();
}
async function eventById(env, id) {
  const e = await env.DB.prepare('SELECT * FROM eventos WHERE id = ?').bind(id).first();
  if (!e) throw fail(404, 'Evento não encontrado.');
  return e;
}
async function session(request, env, required = 'operator') {
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
  const p = await verify(env, token, 'session');
  if (!p || !['admin','operator'].includes(p.role)) throw fail(401, 'Entre para continuar.');
  if (required === 'admin' && p.role !== 'admin') throw fail(403, 'Acesso administrativo necessário.');
  return p;
}
async function bodyJson(request) {
  try {
    const b = await request.json();
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw Error();
    return b;
  } catch { throw fail(400, 'JSON inválido.'); }
}
async function checkUpload(file, type, max) {
  if (!file || typeof file.arrayBuffer !== 'function' || file.type !== type || file.size > max || !file.size)
    throw fail(400, 'Arquivo inválido ou muito grande.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const magic = type === 'image/png' ? [137,80,78,71,13,10,26,10] : [255,216,255];
  if (!magic.every((v,i) => bytes[i] === v)) throw fail(400, 'Conteúdo do arquivo inválido.');
  return bytes;
}
async function login(request, env) {
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12 ||
      !env.OPERATOR_PASSWORD || env.OPERATOR_PASSWORD.length < 12)
    throw fail(503, 'Configure as senhas do servidor.');
  await signingKey(env);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const hash = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(env.SESSION_SECRET + ':' + ip))));
  const windowId = Math.floor(Date.now()/300000);
  const attempt = await env.DB.prepare(
    'INSERT INTO auth_attempts (chave, janela, tentativas) VALUES (?, ?, 1) ' +
    'ON CONFLICT(chave, janela) DO UPDATE SET tentativas = tentativas + 1 RETURNING tentativas'
  ).bind(hash, windowId).first();
  if (attempt.tentativas > 20) throw fail(429, 'Muitas tentativas. Aguarde cinco minutos.');
  // Limpeza eventual de janelas antigas.
  if (attempt.tentativas === 1) await env.DB.prepare('DELETE FROM auth_attempts WHERE janela < ?').bind(windowId-2).run();
  const b = await bodyJson(request);
  if (!['admin','operator'].includes(b.role) || typeof b.password !== 'string' || b.password.length > 256)
    throw fail(400, 'Credenciais inválidas.');
  const admin = await equalSecret(b.password, env.ADMIN_PASSWORD);
  const operator = await equalSecret(b.password, env.OPERATOR_PASSWORD);
  if (!admin && !(b.role === 'operator' && operator)) throw fail(401, 'Senha incorreta.');
  await env.DB.prepare('DELETE FROM auth_attempts WHERE chave=? AND janela=?').bind(hash,windowId).run();
  const role = admin ? 'admin' : 'operator';
  return json({ token: await sign(env, { kind:'session', role }, 3600), role, expiresIn:3600 });
}
async function route(request, env) {
  const url = new URL(request.url), p = url.pathname, m = request.method;
  const q = url.searchParams;
  if (p === '/' && m === 'GET') return json({ status:'online', service:'PhotoPrint API', version:'4.0' });
  if (p === '/login' && m === 'POST') return login(request, env);
  if (p === '/session' && m === 'GET') return json({ role:(await session(request, env)).role });
  if ((p === '/get-all-states' || p === '/status') && m === 'GET') {
    const e = await active(env);
    const config = { evento:e?.nome || 'Geral', status:e ? 'ONLINE' : 'OFFLINE',
      formato:e?.formato || '10X15V', livro:e?.livro === 1, cor:e?.cor || '#39ff14',
      eventoId:e ? String(e.id) : '', temMoldura:e?.tem_moldura === 1, copiasExtras:e?.copias_extras || 0 };
    if (p === '/status') return json({ ...config, tem_moldura:config.temMoldura });
    let moldura = '', molduraUrl = '', molduraVersao = 0;
    if (e && config.temMoldura) {
      const fmt = frameFormat(e.formato).toLowerCase();
      let key = `eventos/${e.id}/moldura_${fmt}.png`;
      let head = await env.MY_BUCKET.head(key);
      if (!head) { key = `eventos/${e.id}/moldura.png`; head = await env.MY_BUCKET.head(key); }
      if (head) {
        molduraVersao = head.uploaded?.getTime() || 0;
        molduraUrl = `${url.origin}/moldura?eventoId=${e.id}&formato=${fmt}&v=${molduraVersao}`;
        if (q.get('semMoldura') !== '1') {
          const obj = await env.MY_BUCKET.get(key);
          if (obj) {
            const bytes = new Uint8Array(await obj.arrayBuffer());
            let binary = '';
            for (let i=0; i<bytes.length; i+=32768) binary += String.fromCharCode(...bytes.subarray(i,i+32768));
            moldura = 'data:image/png;base64,' + btoa(binary);
          }
        }
      }
    }
    return json({ config, moldura, molduraUrl, molduraVersao });
  }
  if (p === '/moldura' && m === 'GET') {
    const id = idOf(q.get('eventoId')), fmt = frameFormat(q.get('formato')).toLowerCase();
    const e = await active(env);
    if (!e || e.id !== id || e.tem_moldura !== 1 || fmt !== String(e.formato).toLowerCase())
      throw fail(404, 'Moldura indisponível.');
    const obj = await env.MY_BUCKET.get(`eventos/${id}/moldura_${fmt}.png`) ||
      await env.MY_BUCKET.get(`eventos/${id}/moldura.png`);
    if (!obj) throw fail(404, 'Moldura não encontrada.');
    return new Response(obj.body, { headers:{ 'Content-Type':'image/png', 'Cache-Control':'no-cache' } });
  }
  if ((p === '/list-photos' || p === '/fotos-ativas') && m === 'GET') {
    await session(request, env);
    const e = await active(env);
    if (!e || (p === '/list-photos' && q.get('evento') && q.get('evento') !== e.nome)) {
      return json(p === '/list-photos' ? [] : { ativo:false, evento:'', eventoId:'', fotos:[] });
    }
    const objects = (await allObjects(env, `eventos/${e.id}/fotos/`)).filter(o => photoKey(o.key));
    objects.sort((a,b) => new Date(a.uploaded)-new Date(b.uploaded) || a.key.localeCompare(b.key));
    const fotos = await Promise.all(objects.map(async o => {
      const token = await sign(env, { kind:'photo', key:o.key }, 86400);
      return { key:o.key, size:o.size, uploaded:o.uploaded, url:`${url.origin}/photo?token=${encodeURIComponent(token)}` };
    }));
    return json(p === '/list-photos' ? fotos : { ativo:true, evento:e.nome, eventoId:String(e.id), formato:e.formato, fotos });
  }
  if (p === '/photo' && m === 'GET') {
    let key;
    if (q.has('token')) {
      const claims = await verify(env, q.get('token'), 'photo');
      if (!claims || !photoKey(claims.key)) throw fail(403, 'Link inválido ou expirado.');
      key = claims.key;
    } else {
      await session(request, env);
      key = q.get('key');
      if (!photoKey(key)) throw fail(400, 'Chave de foto inválida.');
    }
    const obj = await env.MY_BUCKET.get(key);
    if (!obj) throw fail(404, 'Foto não encontrada.');
    return new Response(obj.body, { headers:{ 'Content-Type':'image/jpeg', 'Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff' } });
  }
  if (p === '/eventos' && m === 'GET') {
    await session(request, env, 'admin');
    return json({ success:true, eventos:(await env.DB.prepare('SELECT * FROM eventos ORDER BY data DESC, id DESC').all()).results });
  }
  if (p === '/criar-evento' && m === 'POST') {
    await session(request, env, 'admin');
    const d = eventData(await bodyJson(request));
    const r = await env.DB.prepare(
      'INSERT INTO eventos (nome,data,formato,livro,cor,ativo,tem_moldura,copias_extras) VALUES (?,?,?,?,?,0,0,?)'
    ).bind(d.nome,d.data,d.formato,d.livro,d.cor,d.extras).run();
    return json({ success:true, id:r.meta.last_row_id });
  }
  const edit = p.match(/^\/atualizar-evento\/(\d+)$/);
  if (edit && m === 'PUT') {
    await session(request, env, 'admin');
    const id = idOf(edit[1]); const existing = await eventById(env,id);
    const changes = await bodyJson(request);
    const d = eventData({ nome:existing.nome, data:existing.data, formato:existing.formato,
      livro:existing.livro, cor:existing.cor, copiasExtras:existing.copias_extras || 0, ...changes });
    // A ativação é exclusiva de /set-config.
    await env.DB.prepare('UPDATE eventos SET nome=?,data=?,formato=?,livro=?,cor=?,copias_extras=? WHERE id=?')
      .bind(d.nome,d.data,d.formato,d.livro,d.cor,d.extras,id).run();
    return json({ success:true });
  }
  const del = p.match(/^\/deletar-evento\/(\d+)$/);
  if (del && m === 'DELETE') {
    await session(request, env, 'admin');
    const id = idOf(del[1]); const e = await eventById(env,id);
    if (e.ativo === 1) throw fail(409, 'Desative o evento antes de excluir.');
    await deleteObjects(env, `eventos/${id}/`);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM fotos WHERE evento_id=?').bind(id),
      env.DB.prepare('DELETE FROM eventos WHERE id=?').bind(id)
    ]);
    return json({ success:true });
  }
  if (p === '/set-config' && m === 'POST') {
    await session(request, env, 'admin');
    const b = await bodyJson(request);
    if (!['ONLINE','OFFLINE'].includes(b.status)) throw fail(400, 'Status inválido.');
    if (b.cor != null && !/^#[0-9a-f]{6}$/i.test(String(b.cor))) throw fail(400, 'Cor inválida.');
    let id;
    if (b.status === 'ONLINE') { id = idOf(b.eventoId); await eventById(env,id); }
    const stmts = [env.DB.prepare('UPDATE eventos SET ativo=0')];
    if (id) stmts.push(env.DB.prepare('UPDATE eventos SET ativo=1, cor=COALESCE(?,cor) WHERE id=?').bind(b.cor || null,id));
    await env.DB.batch(stmts);
    return json({ success:true });
  }
  if (p === '/upload-moldura' && m === 'POST') {
    await session(request, env, 'admin');
    const form = await request.formData(), id = idOf(form.get('eventoId')), fmt = frameFormat(form.get('formato'));
    await eventById(env,id);
    const bytes = await checkUpload(form.get('moldura'),'image/png',15*1024*1024);
    await env.MY_BUCKET.put(`eventos/${id}/moldura_${fmt.toLowerCase()}.png`,bytes,
      { httpMetadata:{ contentType:'image/png' } });
    await env.DB.prepare('UPDATE eventos SET tem_moldura=1 WHERE id=?').bind(id).run();
    return json({ success:true });
  }
  if (p === '/salvar-foto' && m === 'POST') {
    await session(request, env);
    const form = await request.formData(), id = idOf(form.get('eventoId'));
    const e = await active(env);
    if (!e || e.id !== id) throw fail(409, 'O evento mudou ou está offline.');
    const stamp = String(form.get('timestamp') || Date.now());
    const key = `eventos/${id}/fotos/${stamp}.jpg`;
    if (!photoKey(key)) throw fail(400, 'Identificador de foto inválido.');
    const bytes = await checkUpload(form.get('foto'),'image/jpeg',20*1024*1024);
    await env.MY_BUCKET.put(key,bytes,{ httpMetadata:{ contentType:'image/jpeg' } });
    try {
      await env.DB.prepare('INSERT INTO fotos (evento_id,foto_path,timestamp) SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM fotos WHERE foto_path=?)')
        .bind(id,key,Date.now(),key).run();
    } catch (err) {
      // O objeto fica disponível para reconciliação, sem confirmar sucesso ao cliente.
      throw fail(503, 'Foto armazenada, mas o registro falhou. Reenvie com o mesmo identificador.');
    }
    return json({ success:true, key });
  }
  if (p === '/photo' && m === 'DELETE') {
    await session(request, env, 'admin');
    const key = q.get('key');
    if (key === 'all') {
      const e = await active(env);
      if (!e) throw fail(409, 'Nenhum evento ativo.');
      await deleteObjects(env,`eventos/${e.id}/fotos/`);
      await env.DB.prepare('DELETE FROM fotos WHERE evento_id=?').bind(e.id).run();
    } else {
      if (!photoKey(key)) throw fail(400, 'Chave de foto inválida.');
      await env.MY_BUCKET.delete(key);
      await env.DB.prepare('DELETE FROM fotos WHERE foto_path=?').bind(key).run();
    }
    return json({ success:true });
  }
  if (p === '/get-state' && m === 'GET') {
    await session(request, env);
    const command = await env.DB.prepare(
      "SELECT id FROM comandos WHERE estado='pendente' AND expira_em > ? ORDER BY criado_em, id LIMIT 1"
    ).bind(Date.now()).first();
    if (command) return json({ state:'capturing', commandId:command.id });
    const obj = await env.MY_BUCKET.get('system/app_state.json');
    const previous = obj ? await obj.json() : { state:'start', version:0 };
    return json(previous.state === 'capturing' ? { state:'start', version:0 } : previous);
  }
  if (p === '/set-state' && m === 'POST') {
    await session(request, env);
    const b = await bodyJson(request);
    if (!['start','capturing','options'].includes(b.state)) throw fail(400, 'Estado inválido.');
    if (b.state === 'capturing') {
      const id = crypto.randomUUID(), now = Date.now();
      await env.DB.prepare('DELETE FROM comandos WHERE expira_em < ?').bind(now - 86400000).run();
      await env.DB.prepare("INSERT INTO comandos (id,estado,criado_em,expira_em) VALUES (?,'pendente',?,?)")
        .bind(id,now,now+45000).run();
      return json({ success:true, commandId:id });
    }
    if (b.commandId) {
      const result = await env.DB.prepare(
        "UPDATE comandos SET estado='consumido' WHERE id=? AND estado='pendente' AND expira_em > ?"
      ).bind(String(b.commandId),Date.now()).run();
      if (result.meta.changes !== 1) throw fail(409, 'Comando já consumido ou expirado.');
      return json({ success:true });
    }
    await env.MY_BUCKET.put('system/app_state.json',JSON.stringify({ state:b.state, time:Date.now() }));
    return json({ success:true });
  }
  if (p === '/criar-pedido' && m === 'POST') {
    await session(request, env);
    const b = await bodyJson(request), id = idOf(b.eventoId);
    await eventById(env,id);
    if (!Array.isArray(b.itens) || !b.itens.length || b.itens.length > 100 ||
        b.itens.some(i => !i || !Number.isInteger(i.qtd) || i.qtd < 1 || i.qtd > 100))
      throw fail(400, 'Itens inválidos.');
    const codigo = 'PP-' + crypto.randomUUID().replace(/-/g,'').slice(0,16).toUpperCase();
    const payload = { codigo, eventoId:String(id), eventoNome:String(b.eventoNome || '').slice(0,120),
      formato:frameFormat(b.formato), itens:b.itens, totalCopias:b.itens.reduce((s,i)=>s+i.qtd,0),
      status:'pendente', criadoEm:new Date().toISOString() };
    await env.MY_BUCKET.put(`system/pedidos/${codigo}.json`,JSON.stringify(payload));
    let registradoD1 = true;
    try {
      await env.DB.prepare('INSERT INTO pedidos (codigo,evento_id,evento_nome,formato,itens_json,total_copias,status,criado_em) VALUES (?,?,?,?,?,?,?,?)')
        .bind(codigo,id,payload.eventoNome,payload.formato,JSON.stringify(payload.itens),payload.totalCopias,payload.status,payload.criadoEm).run();
    } catch { registradoD1 = false; }
    return json({ success:true, codigo, totalCopias:payload.totalCopias, registradoD1 });
  }
  const legacy = {
    '/trigger':['system/trigger_state.json',{ triggered:true }],
    '/photo-ready':['system/photo_ready.json',{ ready:true }],
    '/trigger-print':['system/print_state.json',{ printTriggered:true }],
    '/clear-print':['system/print_state.json',{ printTriggered:false }]
  };
  if (legacy[p] && m === 'POST') {
    await session(request, env);
    const [key,data] = legacy[p];
    if (p === '/trigger-print') {
      const b = await bodyJson(request);
      if (!Number.isInteger(b.copias) || b.copias < 1 || b.copias > 100) throw fail(400, 'Cópias inválidas.');
      data.copias = b.copias;
    }
    await env.MY_BUCKET.put(key,JSON.stringify({ ...data, time:Date.now() }));
    if (p === '/clear-print') await env.MY_BUCKET.put('system/photo_ready.json',JSON.stringify({ ready:false }));
    return json({ success:true });
  }
  if (p === '/check-print' && m === 'GET') {
    await session(request, env);
    const obj = await env.MY_BUCKET.get('system/print_state.json');
    return json(obj ? await obj.json() : { printTriggered:false });
  }
  throw fail(404, 'Rota não encontrada.');
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = new Set([new URL(request.url).origin, ...String(env.ALLOWED_ORIGINS || '').split(',').map(s=>s.trim()).filter(Boolean)]);
    if (origin && !allowed.has(origin)) return json({ error:'Origem não autorizada.' },403);
    const cors = { 'Vary':'Origin', 'Access-Control-Allow-Methods':'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers':'Content-Type, Authorization', 'Access-Control-Max-Age':'600' };
    if (origin) cors['Access-Control-Allow-Origin'] = origin;
    if (request.method === 'OPTIONS') return new Response(null,{ status:204, headers:cors });
    try {
      const response = await route(request,env);
      const headers = new Headers(response.headers);
      for (const [k,v] of Object.entries(cors)) headers.set(k,v);
      headers.set('X-Content-Type-Options','nosniff');
      return new Response(response.body,{ status:response.status, headers });
    } catch (e) {
      console.error('PhotoPrint:', e.status || 500, e.status ? e.message : 'Falha interna');
      const response = json({ error:e.status ? e.message : 'Falha interna do servidor.' },e.status || 500);
      for (const [k,v] of Object.entries(cors)) response.headers.set(k,v);
      return response;
    }
  }
};
