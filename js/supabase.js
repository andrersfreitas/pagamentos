// ── SUPABASE + LOCALSTORAGE ─────────────────────────────
var SB_URL = 'https://ctbrbdoryxgvqeyxzjdn.supabase.co';
var SB_KEY = 'sb_publishable_4Hqrv5VCeT8_SgBAvBiBZA_tj05RdGS';
var LS_KEY = 'novatrans_v2_testes_dados';
var _autoSaveTimer = null;
var _sbOnline = false;
var _lastSyncHash = null;
var _dadosConfirmados = false;
var _sbAccessToken = null;
// Cache financeiro exclusivamente em memória nesta versão.
var _cacheFinanceiro = null;
var cacheFinanceiro = {getItem:function(){return _cacheFinanceiro;},setItem:function(k,v){_cacheFinanceiro=v;},removeItem:function(){_cacheFinanceiro=null;}};
var _syncEmCurso = false;
var _syncPendente = false;
var _exclusoes = {consolidado:new Map(), pagamentos_oji:new Map()};

function removerRegistro(tabela, itens, idx){
  if(!podeGravar() || _syncEmCurso || !itens[idx]) return false;
  var item=itens[idx];
  if(item.id) _exclusoes[tabela].set(item.id, true);
  itens.splice(idx,1);
  return true;
}
function podeGravar(){ return _dadosConfirmados && _sbOnline && typeof _perfilAtual !== 'undefined' && _perfilAtual === 'adm'; }

// Sincronização por registro (consolidado/pagamentos_oji): em vez de apagar
// tudo e reinserir a cada autosave, guardamos os ids já conhecidos na nuvem
// (pra detectar exclusões) e um "fingerprint" do último estado enviado de
// cada registro (pra não reenviar o que não mudou).
var _consIdsCarregados = [];
var _pagIdsCarregados = [];
var _consSyncCache = {};
var _pagSyncCache = {};

// ── API Supabase ──
function sbHeaders(){
  return {
    'Content-Type': 'application/json',
    'apikey': SB_KEY,
    'Authorization': 'Bearer ' + (_sbAccessToken || SB_KEY),
    'Prefer': 'return=minimal'
  };
}

function sbFetch(path, opts){
  if (SB_URL !== 'https://ctbrbdoryxgvqeyxzjdn.supabase.co') return Promise.reject(new Error('Ambiente de testes: conexão bloqueada'));
  if (!_sbAccessToken) return Promise.reject(new Error('Autenticação obrigatória'));
  if (opts && opts.method && !/^(GET|HEAD)$/i.test(opts.method) && !podeGravar()) return Promise.reject(new Error('Gravação bloqueada'));

  return fetch(SB_URL + '/rest/v1/' + path, Object.assign({}, opts, {headers:Object.assign({}, sbHeaders(), opts && opts.headers, {'Authorization':'Bearer '+_sbAccessToken,'apikey':SB_KEY})}));
}

// Busca TODAS as linhas de uma consulta, paginando com o header Range do
// PostgREST. Isso evita que um limite de "Max Rows" configurado no painel
// do Supabase (que trunca silenciosamente qualquer consulta, mesmo com
// ?limit= maior) faça o sistema carregar menos registros do que existem.
function sbFetchAll(path){
  var all = [];
  var TAM_PAGINA = 1000;
  function buscarPagina(offset){
    return sbFetch(path, {
      headers: Object.assign({}, sbHeaders(), {
        'Range-Unit': 'items',
        'Range': offset+'-'+(offset+TAM_PAGINA-1),
        'Prefer': 'count=exact'
      })
    })
    .then(function(r){
      if(!r.ok && r.status!==206) throw new Error('HTTP '+r.status);
      var contentRange = r.headers.get('content-range') || '';
      var total = parseInt(contentRange.split('/')[1], 10);
      if(offset===0) buscarPagina.total=total;
      if(total!==buscarPagina.total)throw new Error('Total mudou durante a paginação');
      return r.json().then(function(rows){
        all = all.concat(rows);
        if(!Array.isArray(rows) || !Number.isFinite(total) || all.length>total || (!rows.length && all.length<total)) throw new Error('Paginação incompleta');
        if(rows.length>0 && all.length<total){
          return buscarPagina(offset+rows.length);
        }
        return all;
      });
    });
  }
  return buscarPagina(0);
}

// Testar conexão ao Supabase
function testarConexao(){
  return sbFetch('consolidado?limit=1')
    .then(function(r){ _sbOnline = r.ok; return r.ok; })
    .catch(function(){ _sbOnline = false; return false; });
}

function setBadge(txt, ok){
  var badge = document.getElementById('autosave-badge');
  badge.textContent = txt;
  badge.style.background = ok ? '#dcfce7' : '#fef3c7';
  badge.style.color      = ok ? '#15803d' : '#92400e';
  badge.style.borderColor= ok ? '#bbf7d0' : '#fde68a';
  badge.style.display = '';

  // Espelhar no dot compacto e no painel de detalhe do mobile
  var dot = document.getElementById('sync-dot-mobile');
  if(dot){
    dot.style.background = ok ? '#dcfce7' : '#fef3c7';
    dot.style.color      = ok ? '#15803d' : '#92400e';
  }
  var detalhe = document.getElementById('sync-detalhe-mobile');
  if(detalhe) detalhe.textContent = txt;
}

function toggleSyncDetalheMobile(){
  var el = document.getElementById('sync-detalhe-mobile');
  el.style.display = (el.style.display === 'none' || !el.style.display) ? '' : 'none';
}

function toggleMenuAcoesMobile(){
  var dd = document.getElementById('dropdown-acoes-mobile');
  dd.style.display = (dd.style.display === 'none' || !dd.style.display) ? '' : 'none';
}
document.addEventListener('click', function(e){
  var menu = document.getElementById('menu-acoes-mobile');
  if(menu && !menu.contains(e.target)){
    var dd = document.getElementById('dropdown-acoes-mobile');
    if(dd) dd.style.display = 'none';
  }
});

function marcarAlteracao(){
  var el = document.getElementById('topbar-count');
  if(el) el.textContent = consAtivos().length + ' documentos';
  clearTimeout(_autoSaveTimer);
  _autoSaveTimer = setTimeout(autoSave, 1500);
}

// ── AUTOSAVE: Supabase + localStorage ──
function autoSave(){
  if(_syncEmCurso){_syncPendente=true;return;}
  if(!podeGravar()){ setBadge('Gravação bloqueada: dados não confirmados ou acesso restrito', false); return; }
  CONS.forEach(recalcStatus);

  // Sincronizar com Supabase
  return sincronizarSupabase();
}

function mapConsParaSupabase(r){
  return {doc:r.doc, tipo:r.tipo, em:r.em||null, venc:r.venc||null, pgto:r.pgto||null, val:r.val==null?null:Number(r.val), vei:r.vei==null?null:r.vei, cancelado:!!r.cancelado};
}
function mapPagParaSupabase(r){
  return {doc:r.doc, data:r.data||null, valor:r.valor==null?null:Number(r.valor)};
}

async function enviarLoteFinanceiro(changes){
  var response=await sbFetch('rpc/novatrans_sync',{
    method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({changes:changes})
  });
  if(!response.ok){
    var erro=await response.json().catch(function(){return {};});
    if(erro.code==='40001')throw new Error('Conflito de edição. Recarregue para consultar a versão atual.');
    throw new Error('Gravação não confirmada. Recarregue antes de tentar novamente.');
  }
  var rows=await response.json();
  if(!Array.isArray(rows)||rows.length!==changes.length||rows.some(function(r,i){
    return !r||!r.id||(changes[i].id&&r.id!==changes[i].id);
  }))throw new Error('Resposta incompleta. Recarregue para conferir os dados.');
  return rows;
}

function hashFinanceiro(){
  return JSON.stringify(CONS.map(mapConsParaSupabase))+'|'+JSON.stringify(PAG_OJI.map(mapPagParaSupabase));
}

function haAlteracoesFinanceiras(){
  return _syncEmCurso || (_lastSyncHash!==null && _lastSyncHash!==hashFinanceiro()) ||
    _exclusoes.consolidado.size>0 || _exclusoes.pagamentos_oji.size>0;
}

function sincronizarSupabase(){
  if(!podeGravar()) return;
  if(_syncEmCurso){_syncPendente=true;return;}
  var currentHash = hashFinanceiro();
  if(currentHash === _lastSyncHash && !_exclusoes.consolidado.size && !_exclusoes.pagamentos_oji.size){
    setBadge('✓ Sem alterações para sincronizar', true);
    return;
  }
  setBadge('\u231B Sincronizando...', true);

  _syncEmCurso = true;
  var lote=[];
  function preparar(tabela,itens,ids,cache,map){
    var atuais=new Set(itens.map(function(item){return item.id;}));
    ids.forEach(function(id){
      if(atuais.has(id))return;
      if(!_exclusoes[tabela].has(id) || !cache[id])throw new Error('Exclusão implícita bloqueada');
      lote.push({cache:cache,change:{table:tabela,id:id,before:JSON.parse(cache[id]),operation:'delete'}});
    });
    itens.forEach(function(item){
      var data=map(item), fingerprint=JSON.stringify(data);
      if(item.id && cache[item.id]===fingerprint)return;
      if(item.id && !cache[item.id])throw new Error('Registro sem versão confirmada');
      lote.push({item:item,cache:cache,change:{table:tabela,id:item.id||null,before:item.id?JSON.parse(cache[item.id]):null,data:data}});
    });
  }
  return Promise.resolve().then(function(){
    preparar('consolidado',CONS,_consIdsCarregados,_consSyncCache,mapConsParaSupabase);
    preparar('pagamentos_oji',PAG_OJI,_pagIdsCarregados,_pagSyncCache,mapPagParaSupabase);
    if(!lote.length)return [];
    return enviarLoteFinanceiro(lote.map(function(x){return x.change;}));
  }).then(function(rows){
    lote.forEach(function(x,i){
      var id=rows[i].id;
      if(!x.item){
        delete x.cache[id];
        _exclusoes[x.change.table].delete(id);
        return;
      }
      x.item.id=id;
      x.cache[id]=JSON.stringify(x.change.table==='consolidado'?mapConsParaSupabase(rows[i]):mapPagParaSupabase(rows[i]));
    });
    _consIdsCarregados=Object.keys(_consSyncCache);
    _pagIdsCarregados=Object.keys(_pagSyncCache);
    var hora2 = new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
    setBadge('\u2713 Sincronizado \u00e0s ' + hora2 + ' \u2014 ' + CONS.length + ' docs', true);
    _lastSyncHash = currentHash;
    var el=document.getElementById('topbar-count');
    if(el) el.textContent=consAtivos().length+' documentos';
    // Persistir os ids atribuídos aos registros novos também no cache local
    try{ cacheFinanceiro.setItem(LS_KEY, JSON.stringify({
      ts:new Date().toISOString(), CONS:CONS, PAG_OJI:PAG_OJI, VEICS:VEICS, MC:MC, MO:MO
    })); }catch(e){}
  })
  .catch(function(e){
    console.error('Erro sync Supabase:', e);
    _dadosConfirmados=false;
    setBadge(e.message,false);
  }).finally(function(){_syncEmCurso=false;var repetir=_syncPendente;_syncPendente=false;if(repetir&&podeGravar())autoSave();});
}

// ── CARREGAR DADOS: Supabase → localStorage → HTML ──
function carregarDados(){
  _dadosConfirmados=false;
  clearTimeout(_autoSaveTimer);
  setBadge('\u231B Carregando dados da nuvem...', true);

  return testarConexao().then(function(online){
    if(!online){
      setBadge('\u26A0 Offline \u2014 usando dados locais', false);
      return restaurarDoLocalStorage();
    }

    // Carregar CONS do Supabase (paginado — traz TODOS os registros, mesmo
    // que o projeto tenha um "Max Rows" configurado abaixo do total real)
    return sbFetchAll('consolidado?select=*&order=em.asc,id.asc')
    .then(function(cons_data){
      return sbFetchAll('pagamentos_oji?select=*&order=data.desc,id.asc')
      .then(function(pag_data){
        if(!Array.isArray(cons_data) || !Array.isArray(pag_data)){
          throw new Error('Dados inválidos do Supabase');
        }

        // ── PROTEÇÃO CONTRA PERDA SILENCIOSA DE DADOS ──
        // Se a nuvem trouxer MENOS documentos/lançamentos que o último cache
        // local confiável, avisar e perguntar antes de substituir — pode ser
        // uma sincronização incompleta ou instabilidade do Supabase, não uma
        // exclusão real. Cobre tanto o Consolidado (CONS) quanto os
        // Pagamentos Oji (PAG_OJI).
        try{
          var cacheRaw = cacheFinanceiro.getItem(LS_KEY);
          if(cacheRaw){
            var cachePayload = JSON.parse(cacheRaw);
            var avisos = [];
            var qtdCacheCons = (cachePayload.CONS||[]).length;
            if(qtdCacheCons > 0 && cons_data.length < qtdCacheCons){
              avisos.push({rotulo:'documentos (Consolidado)', nuvem:cons_data.length, cache:qtdCacheCons});
            }
            var qtdCachePag = (cachePayload.PAG_OJI||[]).length;
            if(qtdCachePag > 0 && pag_data.length < qtdCachePag){
              avisos.push({rotulo:'lan\u00e7amentos (Pagamentos Oji)', nuvem:pag_data.length, cache:qtdCachePag});
            }
            if(avisos.length){
              var aceitar = false;
              if(!aceitar){
                setBadge('\u26A0 Usando cache local \u2014 nuvem tinha menos registros', false);
                restaurarDoLocalStorage();
                return false;
              }
            }
          }
        }catch(e){ console.warn('Erro na verificação de proteção de dados:', e); }

        // Substituir CONS com dados do Supabase
        CONS.length = 0;
        cons_data.forEach(function(r){
          var venc = r.venc;
          CONS.push(recalcStatus({
            id:r.id, doc:r.doc, tipo:r.tipo, em:r.em, venc:venc,
            pgto:r.pgto, val:r.val===null?null:Number(r.val), vei:r.vei,
            cancelado:!!r.cancelado, tomador:r.tomador || r.cliente || null
          }));
        });

        // Substituir PAG_OJI
        PAG_OJI.length = 0;
        pag_data.forEach(function(r){
          PAG_OJI.push({id:r.id, doc:r.doc, data:r.data, valor:r.valor===null?null:Number(r.valor)});
        });

        // O que acabou de vir da nuvem já está, por definição, em sincronia —
        // guarda os ids e um "fingerprint" de cada um, assim o próximo
        // autosave só envia o que realmente mudar a partir de agora.
        _consIdsCarregados.length = 0;
        _consSyncCache = {};
        CONS.forEach(function(r){
          if(r.id){ _consIdsCarregados.push(r.id); _consSyncCache[r.id] = JSON.stringify(mapConsParaSupabase(cons_data.find(function(x){return x.id===r.id;}))); }
        });
        _pagIdsCarregados.length = 0;
        _pagSyncCache = {};
        PAG_OJI.forEach(function(r){
          if(r.id){ _pagIdsCarregados.push(r.id); _pagSyncCache[r.id] = JSON.stringify(mapPagParaSupabase(pag_data.find(function(x){return x.id===r.id;}))); }
        });

        // Recalcular VEICS e MC
        VEICS.length=0;
        var vs={};
        CONS.forEach(function(r){ if(r.vei&&!vs[r.vei]){vs[r.vei]=1;VEICS.push(r.vei);} });
        VEICS.sort();
        MC.length=0;
        var ms={};
        CONS.forEach(function(r){ if(r.em){ var m=r.em.slice(0,7); if(!ms[m]){ms[m]=1;MC.push(m);} } });
        MC.sort();
        if(typeof rebuildConsMesFilter==='function') rebuildConsMesFilter();
        MO.length=0;
        var mo={};
        PAG_OJI.forEach(function(r){ if(r.data){ var m=r.data.slice(0,7); if(!mo[m]){mo[m]=1;MO.push(m);} } });
        MO.sort().reverse();

        // Salvar no localStorage como cache
        try{ cacheFinanceiro.setItem(LS_KEY, JSON.stringify({
          ts:new Date().toISOString(), CONS:CONS, PAG_OJI:PAG_OJI, VEICS:VEICS, MC:MC, MO:MO
        })); }catch(e){}

        var ts = new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
        setBadge('\u2713 '+CONS.length+' docs carregados da nuvem \u00e0s '+ts, true);
        clearTimeout(_autoSaveTimer);
        _dadosConfirmados=true;
        _lastSyncHash=hashFinanceiro();
        return true;
      });
    });
  })
  .catch(function(e){
    console.error('Erro ao carregar:', e);
    setBadge('\u26A0 Erro na nuvem \u2014 usando cache local', false);
    return restaurarDoLocalStorage();
  });
}

function restaurarDoLocalStorage(){
  try{
    var raw = cacheFinanceiro.getItem(LS_KEY);
    if(!raw) return false;
    var payload = JSON.parse(raw);
    if(!payload||!payload.CONS||!payload.PAG_OJI||!payload.ts) return false;
    CONS.length=0; payload.CONS.forEach(function(r){
      if(r.em&&r.venc){var ep=r.em.split('-').map(Number),ed=ep[2];if(ed>20){var nm=ep[1]<12?ep[1]+1:1,ny=ep[1]<12?ep[0]:ep[0]+1;var ult=new Date(ny,nm,0).getDate();if(ult<30){var esp=calcVenc(r.em);if(esp&&r.venc!==esp)r.venc=esp;}}}
      CONS.push(r);
    });
    PAG_OJI.length=0; payload.PAG_OJI.forEach(function(r){PAG_OJI.push(r);});
    if(payload.VEICS){VEICS.length=0;payload.VEICS.forEach(function(v){VEICS.push(v);});}
    if(payload.MC){MC.length=0;payload.MC.forEach(function(m){MC.push(m);});}
    if(payload.MO){MO.length=0;payload.MO.forEach(function(m){MO.push(m);});}
    CONS.forEach(recalcStatus);

    // Registros restaurados do cache que j\u00e1 t\u00eam id foram, em algum momento,
    // sincronizados com esse conte\u00fado \u2014 evita reenviar tudo \u00e0 toa assim que
    // a conex\u00e3o voltar.
    _consIdsCarregados.length = 0;
    _consSyncCache = {};
    CONS.forEach(function(r){
      if(r.id){ _consIdsCarregados.push(r.id); _consSyncCache[r.id] = JSON.stringify(mapConsParaSupabase(r)); }
    });
    _pagIdsCarregados.length = 0;
    _pagSyncCache = {};
    PAG_OJI.forEach(function(r){
      if(r.id){ _pagIdsCarregados.push(r.id); _pagSyncCache[r.id] = JSON.stringify(mapPagParaSupabase(r)); }
    });

    var ts=new Date(payload.ts).toLocaleString('pt-BR');
    setBadge('\u2713 Cache local restaurado ('+ts+')', false);
    return true;
  }catch(e){ return false; }
}

