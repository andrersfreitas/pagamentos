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

  // \u2500\u2500 TRAVA DE SEGURAN\u00c7A CONTRA QUEDA SUSPEITA DE DADOS \u2500\u2500
  // sincronizarSupabase() apaga tudo na nuvem e reinsere o que est\u00e1 em
  // mem\u00f3ria. Se por qualquer bug/timing os arrays CONS/PAG_OJI estiverem
  // suspeitosamente menores que o \u00faltimo cache confi\u00e1vel (ex: caiu a zero,
  // ou caiu mais da metade), interrompe ANTES de sobrescrever o cache local
  // e ANTES de sincronizar \u2014 evita repetir a perda de dados dos Pagamentos Oji.
  var cacheAnteriorRaw = cacheFinanceiro.getItem(LS_KEY);
  var cacheAnterior = null;
  try{ if(cacheAnteriorRaw) cacheAnterior = JSON.parse(cacheAnteriorRaw); }catch(e){}
  if(cacheAnterior){
    var qtdConsAntes = (cacheAnterior.CONS||[]).length;
    var qtdPagAntes  = (cacheAnterior.PAG_OJI||[]).length;
    var quedaCons = qtdConsAntes>=5 && CONS.length    < qtdConsAntes*0.5;
    var quedaPag  = qtdPagAntes>=5  && PAG_OJI.length  < qtdPagAntes*0.5;
    if(quedaCons || quedaPag){
      console.error('autoSave BLOQUEADO \u2014 queda suspeita de dados em mem\u00f3ria:',
        {consAntes:qtdConsAntes, consAgora:CONS.length, pagAntes:qtdPagAntes, pagAgora:PAG_OJI.length});
      setBadge('\u26a0 Sincroniza\u00e7\u00e3o bloqueada \u2014 queda suspeita (Consolidado '+qtdConsAntes+'\u2192'+CONS.length+' \u00b7 Oji '+qtdPagAntes+'\u2192'+PAG_OJI.length+'). Recarregue a p\u00e1gina antes de continuar.', false);
      return;
    }
  }

  // Sempre salvar no localStorage como fallback
  try{
    cacheFinanceiro.setItem(LS_KEY, JSON.stringify({
      ts: new Date().toISOString(),
      CONS: CONS, PAG_OJI: PAG_OJI, VEICS: VEICS, MC: MC, MO: MO
    }));
  } catch(e){ console.warn('localStorage cheio:', e); }

  if(!_sbOnline){ setBadge('\u2713 Salvo localmente (offline)', false); return; }

  // Sincronizar com Supabase
  sincronizarSupabase();
}

function mapConsParaSupabase(r){
  return {doc:r.doc, tipo:r.tipo, em:r.em||null, venc:r.venc||null, pgto:r.pgto||null, val:r.val, vei:r.vei||null, cancelado:!!r.cancelado};
}
function mapPagParaSupabase(r){
  return {doc:r.doc, data:r.data||null, valor:r.valor};
}

// Sincroniza uma tabela registro por registro, NUNCA apagando tudo de uma
// vez: exclui só os ids que saíram da lista local, atualiza só os registros
// cujo conteúdo mudou desde a última sincronização (via fingerprint) e
// insere só os que ainda não têm id. Isso elimina o "apaga tudo e
// reinsere" que causava risco de perda de dados em caso de bug/timing.
function sincronizarTabela(nomeTabela, itens, idsCarregados, syncCache, mapParaSupabase){
  var idsAtuais = {};
  itens.forEach(function(r){ if(r.id) idsAtuais[r.id] = true; });
  var idsRemovidos = idsCarregados.filter(function(id){ return !idsAtuais[id]; });

  if(!podeGravar()) return Promise.reject(new Error('Gravação bloqueada'));
  if(idsRemovidos.length) return Promise.reject(new Error('Exclusão implícita bloqueada'));
  var reqs = [];

  idsRemovidos.forEach(function(id){
    reqs.push(
      sbFetch(nomeTabela+'?id=eq.'+id, {method:'DELETE', headers:Object.assign({},sbHeaders(),{'Prefer':'return=minimal'})})
      .then(function(r){ if(!r.ok) throw new Error('HTTP '+r.status); delete syncCache[id]; })
    );
  });

  itens.forEach(function(r){
    if(!r.id) return; // registros novos são tratados abaixo, em lote
    var payload = mapParaSupabase(r);
    var fingerprint = JSON.stringify(payload);
    if(syncCache[r.id] === fingerprint) return; // nada mudou nesse registro, não reenvia
    reqs.push(
      sbFetch(nomeTabela+'?id=eq.'+r.id, {method:'PATCH', headers:Object.assign({},sbHeaders(),{'Prefer':'return=representation'}), body:JSON.stringify(payload)})
      .then(function(resp){ if(!resp.ok) throw new Error('HTTP '+resp.status); return resp.json(); }).then(function(rows){if(!Array.isArray(rows)||rows.length!==1||rows[0].id!==r.id)throw new Error('Alteração não confirmada');syncCache[r.id]=fingerprint;})
    );
  });

  var novos = itens.filter(function(r){ return !r.id; });
  if(novos.length){
    var lotes = [];
    for(var i=0; i<novos.length; i+=100) lotes.push(novos.slice(i,i+100));
    var pInsercao = lotes.reduce(function(p, lote){
      return p.then(function(){
        return sbFetch(nomeTabela, {
          method:'POST',
          headers:Object.assign({}, sbHeaders(), {'Prefer':'return=representation'}),
          body:JSON.stringify(lote.map(mapParaSupabase))
        })
        .then(function(resp){ if(!resp.ok) throw new Error('HTTP '+resp.status); return resp.json(); })
        .then(function(salvos){
          lote.forEach(function(item, idx){
            if(!Array.isArray(salvos)||salvos.length!==lote.length||salvos.some(function(s){return !s.id;}))throw new Error('Resposta de inserção incompleta');
            if(salvos[idx]){
              item.id = salvos[idx].id;
              syncCache[item.id] = JSON.stringify(mapParaSupabase(item));
            }
          });
        });
      });
    }, Promise.resolve());
    reqs.push(pInsercao);
  }

  return Promise.allSettled(reqs).then(function(resultados){
    if(resultados.some(function(r){return r.status==='rejected';}))throw new Error('Uma ou mais gravações falharam');
    idsCarregados.length = 0;
    itens.forEach(function(r){ if(r.id) idsCarregados.push(r.id); });
  });
}

function sincronizarSupabase(){
  if(!podeGravar()) return;
  if(_syncEmCurso){_syncPendente=true;return;}
  if(_consIdsCarregados.some(function(id){return !CONS.some(function(r){return r.id===id;});}) || _pagIdsCarregados.some(function(id){return !PAG_OJI.some(function(r){return r.id===id;});})){setBadge('Exclusão implícita bloqueada',false);return;}
  // Evitar sync desnecessário se dados não mudaram — usa o mesmo payload que
  // seria enviado ao Supabase, então qualquer edição de campo (placa, status,
  // data de pagamento, etc.) muda o hash, não só contagem/soma de valores.
  var currentHash = JSON.stringify(CONS.map(mapConsParaSupabase)) + '|' + JSON.stringify(PAG_OJI.map(mapPagParaSupabase));
  if(currentHash === _lastSyncHash){
    setBadge('✓ Sem alterações para sincronizar', true);
    return;
  }
  setBadge('\u231B Sincronizando...', true);

  _syncEmCurso = true;
  var lote=[];
  function preparar(tabela,itens,cache,map){
    itens.forEach(function(item){
      var data=map(item), fingerprint=JSON.stringify(data);
      if(item.id && cache[item.id]===fingerprint)return;
      if(item.id && !cache[item.id])throw new Error('Registro sem versão confirmada');
      lote.push({item:item,cache:cache,fingerprint:fingerprint,change:{table:tabela,id:item.id||null,before:item.id?JSON.parse(cache[item.id]):null,data:data}});
    });
  }
  return Promise.resolve().then(function(){
    preparar('consolidado',CONS,_consSyncCache,mapConsParaSupabase);
    preparar('pagamentos_oji',PAG_OJI,_pagSyncCache,mapPagParaSupabase);
    if(!lote.length)return [];
    return sbFetch('rpc/novatrans_sync',{method:'POST',body:JSON.stringify({changes:lote.map(function(x){return x.change;})})}).then(function(r){if(!r.ok)throw new Error('Lote rejeitado: '+r.status);return r.json();});
  }).then(function(rows){
    if(!Array.isArray(rows)||rows.length!==lote.length||rows.some(function(r,i){return !r.id||(lote[i].change.id&&r.id!==lote[i].change.id);}))throw new Error('Resposta incompleta');
    lote.forEach(function(x,i){x.item.id=rows[i].id;x.cache[rows[i].id]=x.fingerprint;});
    _consIdsCarregados=CONS.filter(function(r){return r.id;}).map(function(r){return r.id;});
    _pagIdsCarregados=PAG_OJI.filter(function(r){return r.id;}).map(function(r){return r.id;});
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
    setBadge('Erro na nuvem: gravação bloqueada até recarregar',false);
  }).finally(function(){_syncEmCurso=false;var repetir=_syncPendente;_syncPendente=false;if(repetir&&podeGravar())sincronizarSupabase();});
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

        if(!cons_data.length || !pag_data.length) throw new Error('Base de testes inesperadamente vazia');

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
          // Corrige vencimentos calculados com o bug do dia 30 em meses curtos
          // (ex: emissão 21-30/jan → venc deveria ser 28/fev, não 02/mar)
          if(r.em && venc){
            var ep=r.em.split('-').map(Number), ed=ep[2];
            if(ed>20){
              var nm=ep[1]<12?ep[1]+1:1, ny=ep[1]<12?ep[0]:ep[0]+1;
              var ultimo=new Date(ny,nm,0).getDate();
              if(ultimo<30){
                var esperado=calcVenc(r.em);
                if(esperado && venc!==esperado) venc=esperado;
              }
            }
          }
          CONS.push(recalcStatus({
            id:r.id, doc:r.doc, tipo:r.tipo, em:r.em, venc:venc,
            pgto:r.pgto, val:parseFloat(r.val)||0, vei:r.vei||'',
            cancelado:!!r.cancelado
          }));
        });

        // Substituir PAG_OJI
        PAG_OJI.length = 0;
        pag_data.forEach(function(r){
          PAG_OJI.push({id:r.id, doc:r.doc, data:r.data, valor:parseFloat(r.valor)||0});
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
          if(r.id){ _pagIdsCarregados.push(r.id); _pagSyncCache[r.id] = JSON.stringify(mapPagParaSupabase(r)); }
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
        _lastSyncHash=JSON.stringify(CONS.map(mapConsParaSupabase))+'|'+JSON.stringify(PAG_OJI.map(mapPagParaSupabase));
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

