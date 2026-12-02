function toggleNovatransMenu(force) {
  var nav = document.getElementById('nt-tabs');
  if (!nav) return;
  var aberto = nav.classList.toggle('nt-menu-aberto',
    typeof force === 'boolean' ? force : !nav.classList.contains('nt-menu-aberto'));
  nav.querySelector('.nt-more').setAttribute('aria-expanded', String(aberto));
}

function resumoConferencia(documentos, mes, hoje) {
  var situacoes = {ok: {n: 0, centavos: 0}, late: {n: 0, centavos: 0},
    due: {n: 0, centavos: 0}, open: {n: 0, centavos: 0}};
  var veiculos = new Map();
  var total = 0;
  var vencemHoje = 0;
  var semVencimento = 0;

  documentos.forEach(function(doc) {
    if (doc.cancelado || !doc.em || doc.em.slice(0, 7) !== mes) return;
    var centavos = Math.round((Number(doc.val) || 0) * 100);
    var placa = String(doc.vei || '').trim().toUpperCase();
    var veiculo = veiculos.get(placa) || {placa: placa, n: 0, centavos: 0};
    veiculo.n++;
    veiculo.centavos += centavos;
    veiculos.set(placa, veiculo);
    total += centavos;

    if (!doc.venc) {
      semVencimento++;
      return;
    }
    var chave = doc.pgto ? (doc.pgto <= doc.venc ? 'ok' : 'late')
      : (doc.venc < hoje ? 'due' : 'open');
    situacoes[chave].n++;
    situacoes[chave].centavos += centavos;
    if (!doc.pgto && doc.venc === hoje) vencemHoje++;
  });

  return {situacoes: situacoes, total: total, vencemHoje: vencemHoje,
    semVencimento: semVencimento,
    veiculos: Array.from(veiculos.values()).sort(function(a, b) {
      return b.centavos - a.centavos || a.placa.localeCompare(b.placa);
    })};
}

function renderConferencia() {
  var periodo = document.getElementById('nt-mes');
  if (!periodo) return;
  var data = getToday();
  var hoje = [data.getFullYear(), String(data.getMonth() + 1).padStart(2, '0'),
    String(data.getDate()).padStart(2, '0')].join('-');
  var selecionado = periodo.value;
  var meses = Array.from(new Set(CONS.filter(function(doc) {
    return !doc.cancelado && /^\d{4}-(0[1-9]|1[0-2])-/.test(doc.em || '');
  }).map(function(doc) { return doc.em.slice(0, 7); }))).sort().reverse();
  var rotuloMes = new Intl.DateTimeFormat('pt-BR', {month: 'long', year: 'numeric'});
  periodo.replaceChildren();
  meses.forEach(function(mes) {
    periodo.add(new Option(rotuloMes.format(new Date(mes + '-01T12:00:00')), mes));
  });
  periodo.disabled = !meses.length;
  if (!meses.length) periodo.add(new Option('Sem meses com faturamento', ''));
  periodo.value = meses.includes(selecionado) ? selecionado : (meses[0] || '');
  var clientes = document.getElementById('nt-cliente');
  var clienteSelecionado = clientes.value;
  var registros = CONS.filter(function(doc) {
    return !doc.cancelado && doc.em && doc.em.slice(0, 7) === periodo.value;
  });
  var nomes = Array.from(new Set(registros.map(function(doc) {
    return String(doc.tomador || '').trim();
  }).filter(Boolean))).sort(function(a, b) { return a.localeCompare(b, 'pt-BR'); });
  clientes.replaceChildren(new Option('Todos os clientes', 'todos'));
  nomes.forEach(function(nome) { clientes.add(new Option(nome, 'cliente:' + nome)); });
  if (registros.some(function(doc) { return !String(doc.tomador || '').trim(); })) {
    clientes.add(new Option('Sem cliente informado', 'sem'));
  }
  clientes.value = Array.from(clientes.options).some(function(opcao) {
    return opcao.value === clienteSelecionado;
  }) ? clienteSelecionado : 'todos';
  var filtrados = registros.filter(function(doc) {
    var nome = String(doc.tomador || '').trim();
    return clientes.value === 'todos' || clientes.value === (nome ? 'cliente:' + nome : 'sem');
  });
  var moeda = new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'});
  var resumo = resumoConferencia(filtrados, periodo.value, hoje);
  var cards = document.getElementById('nt-situacoes');
  cards.replaceChildren();
  document.getElementById('nt-alerta-ponto').hidden = !(resumo.vencemHoje || resumo.situacoes.due.n);
  document.getElementById('nt-alertas-texto').textContent =
    'No mês selecionado: ' + resumo.situacoes.due.n + ' em atraso · ' + resumo.vencemHoje + ' com vencimento hoje.';
  [['ok', 'Pago no prazo'], ['late', 'Pago com atraso'], ['due', 'Vencidos'],
    ['open', 'A vencer']].forEach(function(item) {
    var info = resumo.situacoes[item[0]];
    var card = document.createElement('article');
    card.className = 'nt-situacao nt-' + item[0];
    var titulo = document.createElement('h2');
    titulo.textContent = item[1];
    var quantidade = document.createElement('p');
    quantidade.textContent = info.n + (info.n === 1 ? ' lançamento' : ' lançamentos');
    var valor = document.createElement('strong');
    valor.textContent = moeda.format(info.centavos / 100);
    var icone = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icone.setAttribute('class', 'nt-status-icone');
    icone.setAttribute('viewBox', '0 0 24 24');
    icone.setAttribute('aria-hidden', 'true');
    var traço = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    traço.setAttribute('d', {
      ok: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M7 12l3 3 7-7',
      late: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 2',
      due: 'M12 3 2 21h20L12 3zm0 6v5m0 3v1',
      open: 'M3 5h18v16H3zM3 10h18M7 2v6m10-6v6'
    }[item[0]]);
    icone.appendChild(traço);
    card.append(icone, titulo, quantidade, valor);
    if (item[0] === 'open' && resumo.vencemHoje) {
      var aviso = document.createElement('span');
      aviso.className = 'nt-vence-hoje';
      aviso.textContent = resumo.vencemHoje + (resumo.vencemHoje === 1 ? ' vence hoje' : ' vencem hoje');
      card.appendChild(aviso);
    }
    cards.appendChild(card);
  });
  var semVencimento = document.getElementById('nt-sem-vencimento');
  semVencimento.hidden = !resumo.semVencimento;
  semVencimento.textContent = 'Documentos sem data de vencimento: ' + resumo.semVencimento;
  document.getElementById('nt-faturado-total').textContent = moeda.format(resumo.total / 100);
  document.getElementById('nt-sem-dados').hidden = resumo.veiculos.length !== 0;
  var linhas = document.getElementById('nt-veiculos-linhas');
  linhas.replaceChildren();
  var maior = Math.max(0, ...resumo.veiculos.map(function(v) { return v.centavos; }));
  resumo.veiculos.forEach(function(veiculo) {
    var linha = linhas.insertRow();
    [veiculo.placa || 'Sem veículo informado', veiculo.n, moeda.format(veiculo.centavos / 100)]
      .forEach(function(valor) { linha.insertCell().textContent = valor; });
    var barra = document.createElement('span');
    barra.className = 'nt-barra-placa';
    barra.setAttribute('aria-hidden', 'true');
    barra.style.setProperty('--proporcao', (maior ? Math.max(0, veiculo.centavos) / maior * 100 : 0) + '%');
    linha.cells[2].appendChild(barra);
  });
}

function abrirBuscaNovatrans(veiculo) {
  showTab('consolidado');
  if (veiculo) {
    var campo = document.getElementById('ms-veiculo');
    var botao = campo && campo.previousElementSibling;
    if (botao) { botao.focus(); botao.click(); }
  } else {
    document.getElementById('fD').focus();
  }
}

function abrirAlertasNovatrans() {
  renderConferencia();
  document.getElementById('nt-alertas').showModal();
}

function abrirContaNovatrans() {
  document.getElementById('nt-conta-perfil').textContent =
    _perfilAtual === 'adm' ? 'Perfil administrador' : 'Perfil de consulta';
  document.getElementById('nt-conta').showModal();
}
