var moedaEmail = new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'});

function dataEmail(data) {
  return data ? fD(data) : '—';
}

function montarEmailPendentes(pendentes) {
  var linhas = pendentes.titulos.map(function(titulo) {
    return '- ' + titulo.tipo + ' nº ' + titulo.doc + ' | Vencimento: ' + dataEmail(titulo.venc) +
      ' | Saldo em aberto: ' + moedaEmail.format(titulo.saldo / 100) +
      (titulo.ambiguo ? ' | Vínculo do pagamento a conferir' : '');
  });
  return {
    assunto: 'Novatrans | Conferência de documentos vencidos',
    mensagem: ['Olá,', '',
      'Poderiam, por favor, conferir os documentos vencidos abaixo e informar a previsão de pagamento?',
      'Se algum deles já foi pago, por favor enviem o comprovante para conferência.', '',
      'Documentos: ' + linhas.length,
      'Saldo em aberto: ' + moedaEmail.format(pendentes.total / 100), '',
      ...linhas, '', 'Obrigado,', 'Novatrans Logística'].join('\n')
  };
}

function montarEmailDocumentos(documentos, filtros) {
  var totalCentavos = 0;
  var linhas = documentos.map(function(doc) {
    var centavos = Math.round((Number(doc.val) || 0) * 100);
    totalCentavos += centavos;
    return '- ' + doc.tipo + ' nº ' + doc.doc + ' | Emissão: ' + dataEmail(doc.em) +
      ' | Vencimento: ' + dataEmail(doc.venc) + ' | Pagamento: ' + dataEmail(doc.pgto) +
      ' | Veículo: ' + (doc.vei || '—') + ' | ' + doc.stLbl +
      ' | Valor: ' + moedaEmail.format(centavos / 100);
  });
  return {
    assunto: 'Novatrans | Relatório de CT-e e NFS-e',
    mensagem: ['Olá,', '', 'Segue a relação de CT-e e NFS-e para conferência.', '',
      'Filtros: ' + (filtros.join(' · ') || 'Sem restrições adicionais'),
      'Documentos: ' + linhas.length,
      'Valor total dos documentos: ' + moedaEmail.format(totalCentavos / 100), '',
      ...linhas, '', 'Obrigado,', 'Novatrans Logística'].join('\n')
  };
}

function prepararEmailPendentes() {
  var pendentes = resumoPendentesOji();
  if (!pendentes.titulos.length) return;
  mostrarEmailNovatrans(montarEmailPendentes(pendentes));
}

function prepararEmailDocumentos() {
  if (!cS.fil.length) {
    window.alert('Nenhum documento corresponde aos filtros atuais.');
    return;
  }
  var filtros = [];
  if (escopoConferencia) filtros.push(document.getElementById('nt-filtro-origem-texto').textContent);
  [['tipo', 'Tipo'], ['status', 'Status'], ['veiculo', 'Veículo'], ['mes', 'Mês de emissão']]
    .forEach(function(item) {
      var rotulos = Array.from(document.querySelectorAll('#ms-' + item[0] + ' input:checked'))
        .map(function(input) { return input.parentElement.textContent.trim(); });
      if (rotulos.length) filtros.push(item[1] + ': ' + rotulos.join(', '));
    });
  var busca = document.getElementById('fD').value.trim();
  if (busca) filtros.push('Busca por documento: ' + busca);
  filtros.push(_incluirCancelados() && !escopoConferencia ? 'Inclui cancelados' : 'Exclui cancelados');
  var documentos = cS.fil.map(function(doc) {
    return Object.assign({}, doc, statusDocumentoConsulta(doc));
  });
  mostrarEmailNovatrans(montarEmailDocumentos(documentos, filtros));
}

function mostrarEmailNovatrans(rascunho) {
  document.getElementById('nt-email-destino').value = '';
  document.getElementById('nt-email-assunto').value = rascunho.assunto;
  document.getElementById('nt-email-mensagem').value = rascunho.mensagem;
  document.getElementById('nt-email-aviso').textContent = '';
  document.getElementById('nt-email').showModal();
}

function linkEmailNovatrans(destino, assunto, mensagem) {
  return 'mailto:' + encodeURIComponent(destino).replace(/%40/g, '@') +
    '?subject=' + encodeURIComponent(assunto) +
    '&body=' + encodeURIComponent(mensagem.replace(/\r?\n/g, '\r\n'));
}

function abrirRascunhoEmail(evento) {
  evento.preventDefault();
  var destino = document.getElementById('nt-email-destino').value;
  var assunto = document.getElementById('nt-email-assunto').value;
  var mensagem = document.getElementById('nt-email-mensagem').value;
  var link = linkEmailNovatrans(destino, assunto, mensagem);
  var aviso = document.getElementById('nt-email-aviso');
  if (link.length > 1900) {
    aviso.textContent = 'A lista é longa para abrir preenchida. Copie a mensagem completa e cole no seu e-mail.';
    return;
  }
  aviso.textContent = 'O rascunho será aberto no aplicativo de e-mail configurado neste computador.';
  window.location.href = link;
}

async function copiarMensagemEmail() {
  var mensagem = document.getElementById('nt-email-mensagem');
  var aviso = document.getElementById('nt-email-aviso');
  try {
    await navigator.clipboard.writeText(mensagem.value);
    aviso.textContent = 'Mensagem copiada.';
  } catch (_) {
    mensagem.focus();
    mensagem.select();
    aviso.textContent = 'Mensagem selecionada. Pressione Ctrl+C para copiar.';
  }
}
