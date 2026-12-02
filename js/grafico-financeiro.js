function seriesFinanceirasMensais(documentos, periodo, data, cliente) {
  var ano = /^\d{4}(?:-|$)/.test(periodo) ? Number(periodo.slice(0, 4)) : data.getFullYear();
  var mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(periodo) ? Number(periodo.slice(5)) - 1 : 11;
  var fimSelecionado = new Date(ano, mes, 1);
  var ultimoMesFechado = new Date(data.getFullYear(), data.getMonth() - 1, 1);
  var fim = fimSelecionado < ultimoMesFechado ? fimSelecionado : ultimoMesFechado;
  var series = Array.from({length: 6}, function(_, indice) {
    var inicio = new Date(fim.getFullYear(), fim.getMonth() - 5 + indice, 1);
    var chave = inicio.getFullYear() + '-' + String(inicio.getMonth() + 1).padStart(2, '0');
    return {chave: chave, inicio: inicio, faturado: 0, recebido: 0};
  });
  var porMes = new Map(series.map(function(item) { return [item.chave, item]; }));
  documentos.forEach(function(doc) {
    if (doc.cancelado || (cliente !== 'todos' && clienteConferencia(doc) !== cliente)) return;
    var valor = Number(doc.val);
    if (!Number.isFinite(valor)) return;
    var centavos = Math.round(valor * 100);
    var emissao = /^\d{4}-\d{2}-\d{2}$/.test(doc.em || '') && porMes.get(doc.em.slice(0, 7));
    var pagamento = /^\d{4}-\d{2}-\d{2}$/.test(doc.pgto || '') && porMes.get(doc.pgto.slice(0, 7));
    if (emissao) emissao.faturado += centavos;
    if (pagamento) pagamento.recebido += centavos;
  });
  return series;
}

function escalaGraficoFinanceiro(series) {
  var valores = series.flatMap(function(mes) { return [mes.faturado, mes.recebido]; });
  var minimo = Math.min(0, ...valores);
  var maximo = Math.max(0, ...valores);
  var alvo = (maximo - minimo) / 3 || 10000;
  var unidade = 10 ** Math.floor(Math.log10(alvo));
  var passo = [1, 2, 2.5, 5, 10].find(function(n) { return n * unidade >= alvo; }) * unidade;
  var piso = Math.floor(minimo / passo) * passo;
  var teto = Math.max(piso + passo, Math.ceil(maximo / passo) * passo);
  var marcas = Array.from({length: Math.round((teto - piso) / passo) + 1}, function(_, i) {
    return piso + i * passo;
  });
  return {piso: piso, teto: teto, marcas: marcas};
}

function renderGraficoFinanceiro(documentos, periodo, data, cliente, moeda) {
  var svg = document.getElementById('nt-grafico-linhas');
  if (!svg) return;
  var meses = seriesFinanceirasMensais(documentos, periodo, data, cliente);
  var escala = escalaGraficoFinanceiro(meses);
  var eixo = document.getElementById('nt-grafico-eixo');
  var botoes = document.getElementById('nt-grafico-meses');
  var mesSelecionado = document.getElementById('nt-grafico-mes-selecionado');
  var valorFaturado = document.getElementById('nt-grafico-valor-faturado');
  var valorRecebido = document.getElementById('nt-grafico-valor-recebido');
  var mesCurto = new Intl.DateTimeFormat('pt-BR', {month: 'short'});
  var mesCompleto = new Intl.DateTimeFormat('pt-BR', {month: 'long', year: 'numeric'});
  var moedaCurta = new Intl.NumberFormat('pt-BR', {
    style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1
  });
  document.getElementById('nt-grafico-periodo').textContent =
    'Meses fechados · ' + mesCompleto.format(meses[0].inicio) + ' a ' + mesCompleto.format(meses[5].inicio);
  svg.replaceChildren();
  eixo.replaceChildren();
  botoes.replaceChildren();

  function elementoSvg(nome, atributos) {
    var elemento = document.createElementNS('http://www.w3.org/2000/svg', nome);
    Object.entries(atributos).forEach(function(item) { elemento.setAttribute(item[0], item[1]); });
    svg.appendChild(elemento);
    return elemento;
  }
  function x(indice) { return 50 + indice * 100; }
  function y(centavos) { return 9 + 162 * (escala.teto - centavos) / (escala.teto - escala.piso); }

  escala.marcas.forEach(function(valor) {
    var posicao = y(valor);
    elementoSvg('line', {x1: 0, x2: 600, y1: posicao, y2: posicao, class: 'nt-grafico-grade-linha'});
    var rotulo = document.createElement('span');
    rotulo.style.top = posicao / 180 * 100 + '%';
    rotulo.textContent = moedaCurta.format(valor / 100);
    eixo.appendChild(rotulo);
  });
  var guia = elementoSvg('line', {x1: 0, x2: 0, y1: 9, y2: 171, class: 'nt-grafico-guia'});
  ['faturado', 'recebido'].forEach(function(tipo) {
    elementoSvg('polyline', {
      points: meses.map(function(mes, i) { return x(i) + ',' + y(mes[tipo]); }).join(' '),
      class: 'nt-grafico-serie nt-grafico-' + tipo
    });
  });

  function selecionar(indice) {
    var mes = meses[indice];
    guia.setAttribute('x1', x(indice));
    guia.setAttribute('x2', x(indice));
    Array.from(botoes.children).forEach(function(botao, i) {
      botao.setAttribute('aria-pressed', String(i === indice));
    });
    mesSelecionado.textContent = mesCompleto.format(mes.inicio);
    valorFaturado.textContent = moeda.format(mes.faturado / 100);
    valorRecebido.textContent = moeda.format(mes.recebido / 100);
  }
  meses.forEach(function(mes, i) {
    var botao = document.createElement('button');
    botao.type = 'button';
    botao.textContent = mesCurto.format(mes.inicio).replace('.', '');
    botao.setAttribute('aria-label', 'Ver valores de ' + mesCompleto.format(mes.inicio));
    botao.onclick = function() { selecionar(i); };
    botoes.appendChild(botao);
    ['faturado', 'recebido'].forEach(function(tipo) {
      elementoSvg('circle', {cx: x(i), cy: y(mes[tipo]), r: 4, class: 'nt-grafico-ponto nt-grafico-' + tipo});
    });
    elementoSvg('rect', {x: i * 100, y: 0, width: 100, height: 180, class: 'nt-grafico-toque'})
      .addEventListener('click', function() { selecionar(i); });
  });
  selecionar(5);
}
