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
  if (!periodo.value) periodo.value = hoje.slice(0, 7);
  var moeda = new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'});
  var resumo = resumoConferencia(CONS, periodo.value, hoje);
  var cards = document.getElementById('nt-situacoes');
  cards.replaceChildren();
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
    card.append(titulo, quantidade, valor);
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
  resumo.veiculos.forEach(function(veiculo) {
    var linha = linhas.insertRow();
    [veiculo.placa || 'Sem veículo informado', veiculo.n, moeda.format(veiculo.centavos / 100)]
      .forEach(function(valor) { linha.insertCell().textContent = valor; });
  });
}
