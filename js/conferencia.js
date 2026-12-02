function toggleNovatransMenu(force) {
  var nav = document.getElementById('nt-tabs');
  if (!nav) return;
  var aberto = nav.classList.toggle('nt-menu-aberto',
    typeof force === 'boolean' ? force : !nav.classList.contains('nt-menu-aberto'));
  nav.querySelector('.nt-more').setAttribute('aria-expanded', String(aberto));
}

var rotulosConferencia = {ok: 'Pago no prazo', late: 'Pago com atraso', due: 'Vencidos', open: 'A vencer'};
var escopoConferencia = null;

function statusConferencia(doc, hoje) {
  if (doc.cancelado || !doc.venc) return null;
  if (doc.pgto) return doc.pgto <= doc.venc ? 'ok' : 'late';
  return doc.venc < hoje ? 'due' : 'open';
}

function documentoNoPeriodo(doc, periodo) {
  return !!(periodo && !doc.cancelado && /^\d{4}-(0[1-9]|1[0-2])-/.test(doc.em || '') &&
    doc.em.slice(0, periodo.length) === periodo);
}

function clienteConferencia(doc) {
  var nome = String(doc.tomador || '').trim();
  return nome ? 'cliente:' + nome : 'sem';
}

function resumoVencimentosConferencia(documentos, hoje) {
  var situacoes = {due: {n: 0, centavos: 0}, open: {n: 0, centavos: 0}};
  var vencemHoje = 0;
  var semVencimento = 0;

  documentos.forEach(function(doc) {
    if (doc.cancelado || doc.pgto) return;
    var chave = statusConferencia(doc, hoje);
    if (!chave) {
      semVencimento++;
      return;
    }
    situacoes[chave].n++;
    situacoes[chave].centavos += Math.round((Number(doc.val) || 0) * 100);
    if (doc.venc === hoje) vencemHoje++;
  });
  return {situacoes: situacoes, vencemHoje: vencemHoje, semVencimento: semVencimento};
}

function resumoVeiculosConferencia(documentos) {
  var veiculos = new Map();
  var total = 0;

  documentos.forEach(function(doc) {
    var centavos = Math.round((Number(doc.val) || 0) * 100);
    var placa = String(doc.vei || '').trim().toUpperCase();
    var veiculo = veiculos.get(placa) || {placa: placa, n: 0, centavos: 0};
    veiculo.n++;
    veiculo.centavos += centavos;
    veiculos.set(placa, veiculo);
    total += centavos;
  });

  return {total: total, veiculos: Array.from(veiculos.values()).sort(function(a, b) {
    return b.centavos - a.centavos || a.placa.localeCompare(b.placa);
  })};
}

function alternarFiltrosConferencia(botao) {
  var campos = document.getElementById('nt-filtros-campos');
  var abertos = campos.classList.toggle('nt-filtros-abertos');
  botao.setAttribute('aria-expanded', String(abertos));
}

function renderConferencia(trocouAno) {
  var periodo = document.getElementById('nt-mes');
  if (!periodo) return;
  var data = getToday();
  var hoje = [data.getFullYear(), String(data.getMonth() + 1).padStart(2, '0'),
    String(data.getDate()).padStart(2, '0')].join('-');
  var ano = document.getElementById('nt-ano');
  var anoAnterior = ano.value;
  var mesAnterior = periodo.value;
  var meses = Array.from(new Set(CONS.filter(function(doc) {
    return documentoNoPeriodo(doc, (doc.em || '').slice(0, 7));
  }).map(function(doc) { return doc.em.slice(0, 7); }))).sort().reverse();
  var anos = Array.from(new Set(meses.map(function(mes) { return mes.slice(0, 4); })));
  ano.replaceChildren();
  anos.forEach(function(valor) { ano.add(new Option(valor, valor)); });
  ano.disabled = !anos.length;
  if (!anos.length) ano.add(new Option('Sem faturamento', ''));
  ano.value = anos.includes(anoAnterior) ? anoAnterior : (anos[0] || '');
  var mesesDoAno = meses.filter(function(mes) { return mes.slice(0, 4) === ano.value; });
  var rotuloMes = new Intl.DateTimeFormat('pt-BR', {month: 'long', year: 'numeric'});
  periodo.replaceChildren(new Option('Ano inteiro', ano.value));
  mesesDoAno.forEach(function(mes) {
    periodo.add(new Option(rotuloMes.format(new Date(mes + '-01T12:00:00')), mes));
  });
  periodo.disabled = !mesesDoAno.length;
  periodo.value = trocouAno || mesAnterior === ano.value ? ano.value
    : (mesesDoAno.includes(mesAnterior) ? mesAnterior : (mesesDoAno[0] || ''));
  var periodoSelecionado = periodo.value;
  var rotuloPeriodo = periodoSelecionado.length === 4 ? 'Ano inteiro de ' + ano.value
    : (periodo.selectedOptions[0] ? periodo.selectedOptions[0].text : '');
  var clientes = document.getElementById('nt-cliente');
  var clienteSelecionado = clientes.value;
  var registros = CONS.filter(function(doc) {
    return documentoNoPeriodo(doc, periodoSelecionado);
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
  document.getElementById('nt-periodo-atual').textContent = rotuloPeriodo || 'Sem período disponível';
  document.getElementById('nt-cliente-atual').textContent = clientes.selectedOptions[0].text;
  var filtrados = registros.filter(function(doc) {
    return clientes.value === 'todos' || clientes.value === clienteConferencia(doc);
  });
  var moeda = new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'});
  var resumo = resumoVeiculosConferencia(filtrados);
  var vencimentos = resumoVencimentosConferencia(CONS, hoje);
  renderGraficoFinanceiro(CONS, periodoSelecionado, data, clientes.value, moeda);
  renderEvolucaoFaturamento(data, clientes.value, moeda);
  var cards = document.getElementById('nt-situacoes');
  cards.replaceChildren();
  document.getElementById('nt-alerta-ponto').hidden = !(vencimentos.vencemHoje || vencimentos.situacoes.due.n);
  document.getElementById('nt-alertas-texto').textContent =
    'Todos os períodos e clientes: ' + vencimentos.situacoes.due.n + ' em atraso · ' + vencimentos.vencemHoje + ' com vencimento hoje.';
  ['due', 'open'].forEach(function(chave) {
    var item = [chave, rotulosConferencia[chave]];
    var info = vencimentos.situacoes[item[0]];
    var card = document.createElement('button');
    card.type = 'button';
    card.disabled = !info.n;
    card.onclick = function() {
      abrirDocumentosConferencia(item[0], hoje);
    };
    card.className = 'nt-situacao nt-' + item[0];
    var titulo = document.createElement('span');
    titulo.className = 'nt-situacao-titulo';
    titulo.textContent = item[1];
    var quantidade = document.createElement('span');
    quantidade.className = 'nt-situacao-contagem';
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
    if (item[0] === 'open' && vencimentos.vencemHoje) {
      var aviso = document.createElement('span');
      aviso.className = 'nt-vence-hoje';
      aviso.textContent = vencimentos.vencemHoje + (vencimentos.vencemHoje === 1 ? ' vence hoje' : ' vencem hoje');
      card.appendChild(aviso);
    }
    if (info.n) {
      var acao = document.createElement('span');
      acao.className = 'nt-card-acao';
      acao.textContent = 'Ver documentos →';
      card.appendChild(acao);
    }
    cards.appendChild(card);
  });
  var semVencimento = document.getElementById('nt-sem-vencimento');
  semVencimento.hidden = !vencimentos.semVencimento;
  semVencimento.textContent = 'Documentos em aberto sem data de vencimento: ' + vencimentos.semVencimento;
  document.getElementById('nt-faturado-total').textContent = moeda.format(resumo.total / 100);
  var placas = resumo.veiculos.filter(function(veiculo) { return !!veiculo.placa; }).length;
  document.getElementById('nt-veiculos-chip').textContent = placas + (placas === 1 ? ' veículo' : ' veículos');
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

function abrirDocumentosConferencia(status, hoje) {
  escopoConferencia = {status: status, hoje: hoje};
  ['tipo', 'status', 'veiculo', 'mes'].forEach(function(id) {
    document.querySelectorAll('#ms-' + id + ' input').forEach(function(campo) {
      campo.checked = false;
    });
    msChecked[id] = [];
    updLbl(id);
  });
  document.getElementById('fD').value = '';
  document.getElementById('f-canc').checked = false;
  document.getElementById('nt-filtro-origem-texto').textContent =
    rotulosConferencia[status] + ' · Todos os períodos e clientes';
  document.getElementById('nt-filtro-origem').hidden = false;
  af();
  showTab('consolidado');
  document.getElementById('nt-filtro-origem').scrollIntoView({block: 'nearest'});
}

function limparEscopoConferencia() {
  if (!escopoConferencia) return;
  escopoConferencia = null;
  document.getElementById('nt-filtro-origem').hidden = true;
  af();
}

function statusDocumentoConsulta(doc) {
  if (!escopoConferencia) return {stKey: doc.stKey, stLbl: doc.stLbl};
  var chave = statusConferencia(doc, escopoConferencia.hoje);
  return {stKey: chave, stLbl: rotulosConferencia[chave]};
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

function calcularEvolucaoFaturamento(documentos, frota, data, cliente) {
  var ano = data.getFullYear();
  var mes = data.getMonth();
  var diaLimite = Math.min(data.getDate(), new Date(ano, mes, 0).getDate());
  var datas = [new Date(ano, mes, 1), new Date(ano, mes - 1, 1)];
  var periodos = datas.map(function(inicio) {
    return inicio.getFullYear() + '-' + String(inicio.getMonth() + 1).padStart(2, '0');
  });
  var rotulos = new Map([['truck', 'Truck'], ['carreta', 'Carreta'],
    ['pickup', 'Pick-up'], ['outros', 'Sem classificação']]);
  function placaNormalizada(placa) {
    return String(placa || '').toUpperCase().replace(/[\s-]/g, '');
  }
  var tiposPorPlaca = new Map();
  frota.forEach(function(veiculo) {
    var placa = placaNormalizada(veiculo.placa);
    if (placa && rotulos.has(veiculo.tipo)) tiposPorPlaca.set(placa, veiculo.tipo);
  });
  var totais = [0, 0];
  var porTipo = new Map();
  rotulos.forEach(function(_, tipo) { porTipo.set(tipo, [0, 0]); });
  documentos.forEach(function(doc) {
    if (doc.cancelado || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(doc.em || '')) return;
    if (cliente !== 'todos' && clienteConferencia(doc) !== cliente) return;
    var indice = periodos.indexOf(doc.em.slice(0, 7));
    if (indice < 0 || Number(doc.em.slice(8)) > diaLimite) return;
    var tipo = tiposPorPlaca.get(placaNormalizada(doc.vei)) || 'outros';
    var centavos = Math.round((Number(doc.val) || 0) * 100);
    porTipo.get(tipo)[indice] += centavos;
    totais[indice] += centavos;
  });
  return {diaLimite: diaLimite, datas: datas, totais: totais,
    tipos: Array.from(rotulos, function(item) {
      return {nome: item[1], totais: porTipo.get(item[0])};
    })};
}

function renderEvolucaoFaturamento(data, cliente, moeda) {
  var resultado = calcularEvolucaoFaturamento(CONS, FROTAS, data, cliente);
  var mesAno = new Intl.DateTimeFormat('pt-BR', {month: 'short', year: 'numeric'});
  var mesExtenso = new Intl.DateTimeFormat('pt-BR', {month: 'long'});
  var porcentagem = new Intl.NumberFormat('pt-BR', {
    style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'exceptZero'
  });
  document.getElementById('nt-evolucao-atual').textContent = mesAno.format(resultado.datas[0]);
  document.getElementById('nt-evolucao-anterior').textContent = mesAno.format(resultado.datas[1]);
  document.getElementById('nt-evolucao-datas').textContent = resultado.datas.map(function(inicio) {
    return (resultado.diaLimite === 1 ? 'Dia 1' : '1 a ' + resultado.diaLimite) + ' de ' + mesExtenso.format(inicio);
  }).join(' × ');
  function linha(tabela, nome, totais) {
    var tr = tabela.insertRow();
    var th = document.createElement('th');
    th.scope = 'row';
    th.textContent = nome;
    tr.appendChild(th);
    totais.forEach(function(valor) { tr.insertCell().textContent = moeda.format(valor / 100); });
    var tendencia = document.createElement('span');
    var variacao = totais[0] - totais[1];
    tendencia.className = 'nt-variacao';
    if (totais[1] === 0 && totais[0] !== 0) {
      tendencia.textContent = 'Sem base';
      tendencia.title = 'Sem faturamento no período anterior';
    } else {
      tendencia.textContent = porcentagem.format(totais[1] ? variacao / Math.abs(totais[1]) : 0);
      if (variacao) tendencia.classList.add(variacao > 0 ? 'nt-variacao-positiva' : 'nt-variacao-negativa');
    }
    tr.insertCell().appendChild(tendencia);
  }
  var total = document.getElementById('nt-evolucao-total');
  var tipos = document.getElementById('nt-evolucao-tipos');
  total.replaceChildren();
  tipos.replaceChildren();
  linha(total, 'Total', resultado.totais);
  var variacaoTotal = total.querySelector('.nt-variacao');
  var chip = document.getElementById('nt-evolucao-chip');
  chip.className = 'nt-resumo-chip ' + variacaoTotal.className;
  chip.textContent = variacaoTotal.textContent;
  chip.title = variacaoTotal.title;
  resultado.tipos.forEach(function(tipo) { linha(tipos, tipo.nome, tipo.totais); });
}

function alternarTiposEvolucao(botao) {
  var aberto = document.getElementById('nt-evolucao-tipos').classList.toggle('nt-evolucao-tipos-abertos');
  botao.setAttribute('aria-expanded', String(aberto));
  botao.textContent = aberto ? 'Ocultar tipos de veículo' : 'Ver por tipo de veículo';
}
