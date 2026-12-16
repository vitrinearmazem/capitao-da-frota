/* Capitão da Frota — app (SPA) */
(function () {
  'use strict';

  var cfg = window.CAPITAO_CONFIG;
  var sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY);

  // Estado em memória
  var state = {
    profile: null,       // {id, nome, perfil, cliente_id}
    clienteNome: '',
    fazendas: [],        // [{id,nome}]
    tratores: [],        // [{id,fazenda_id,numero,modelo,implemento_tipo,roda_2_turnos}]
    pendencias: [],      // abertas, já com item+trator+fazenda
    itens: [],           // a régua do cliente (109 itens) [{id,codigo,descricao,categoria,gravidade,prazo_dias,numero_ficha}]
    operadores: null,    // carregado sob demanda em Configurações
    usuarios: null       // carregado sob demanda em Configurações
  };

  var el = {
    login: document.getElementById('login'),
    app: document.getElementById('app'),
    view: document.getElementById('view'),
    topClient: document.getElementById('top-client'),
    topWho: document.getElementById('top-who'),
    loginForm: document.getElementById('login-form'),
    loginMsg: document.getElementById('login-msg'),
    loginBtn: document.getElementById('login-btn'),
    loginSub: document.getElementById('login-sub'),
    email: document.getElementById('email'),
    senha: document.getElementById('senha'),
    nova: document.getElementById('nova'),
    fEmail: document.getElementById('f-email'),
    fSenha: document.getElementById('f-senha'),
    fNova: document.getElementById('f-nova'),
    btnForgot: document.getElementById('btn-forgot'),
    btnVoltar: document.getElementById('btn-voltar')
  };

  var loginMode = 'login'; // login | forgot | recovery

  function setMode(m) {
    loginMode = m;
    el.loginMsg.textContent = ''; el.loginMsg.className = 'msg';
    el.fEmail.classList.toggle('hide', m === 'recovery');
    el.fSenha.classList.toggle('hide', m !== 'login');
    el.fNova.classList.toggle('hide', m !== 'recovery');
    el.btnForgot.classList.toggle('hide', m !== 'login');
    el.btnVoltar.classList.toggle('hide', m === 'login');
    if (m === 'login') { el.loginBtn.textContent = 'Entrar'; el.loginSub.textContent = 'Painel de comando dos checklists'; }
    if (m === 'forgot') { el.loginBtn.textContent = 'Enviar link de recuperação'; el.loginSub.textContent = 'Digite seu email e enviaremos um link para criar uma nova senha.'; }
    if (m === 'recovery') { el.loginBtn.textContent = 'Salvar nova senha'; el.loginSub.textContent = 'Crie sua nova senha de acesso.'; }
    el.loginBtn.disabled = false;
  }
  el.btnForgot.addEventListener('click', function () { setMode('forgot'); el.email.focus(); });
  el.btnVoltar.addEventListener('click', function () { setMode('login'); el.email.focus(); });

  /* ---------- Datas ---------- */
  function hoje() { var d = new Date(); d.setHours(0, 0, 0, 0); return d; }
  function parseDate(s) { if (!s) return null; var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function diasRestantes(prazoStr) {
    var p = parseDate(prazoStr); if (!p) return null;
    return Math.round((p - hoje()) / 86400000);
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function toISODate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  // segunda-feira da próxima semana (início da próxima semana)
  function proximaSegunda() {
    var d = hoje();
    var dow = d.getDay();                 // 0 Dom .. 6 Sab
    var ateSegunda = (dow === 0 ? -6 : 1 - dow);
    d.setDate(d.getDate() + ateSegunda + 7);
    return d;
  }

  /* ---------- Login ---------- */
  el.loginForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (loginMode === 'forgot') return doForgot();
    if (loginMode === 'recovery') return doRecovery();
    doLogin();
  });

  function doLogin() {
    el.loginMsg.textContent = '';
    el.loginMsg.className = 'msg';
    if (!el.email.value.trim() || !el.senha.value) {
      el.loginMsg.textContent = 'Preencha email e senha.'; el.loginMsg.className = 'msg err'; return;
    }
    el.loginBtn.disabled = true;
    el.loginBtn.textContent = 'Entrando...';
    sb.auth.signInWithPassword({ email: el.email.value.trim(), password: el.senha.value })
      .then(function (r) {
        if (r.error) {
          el.loginMsg.textContent = traduzErroLogin(r.error.message);
          el.loginMsg.className = 'msg err';
          el.loginBtn.disabled = false;
          el.loginBtn.textContent = 'Entrar';
          return;
        }
        iniciarApp();
      });
  }

  function doForgot() {
    var email = el.email.value.trim();
    if (!email) { el.loginMsg.textContent = 'Digite seu email.'; el.loginMsg.className = 'msg err'; return; }
    el.loginBtn.disabled = true; el.loginBtn.textContent = 'Enviando...';
    var redir = location.href.split('#')[0];
    sb.auth.resetPasswordForEmail(email, { redirectTo: redir }).then(function () {
      el.loginMsg.textContent = 'Se este email tiver cadastro, enviamos um link para criar uma nova senha. Confira sua caixa de entrada (e o spam).';
      el.loginMsg.className = 'msg';
      el.loginBtn.disabled = false; el.loginBtn.textContent = 'Enviar link de recuperação';
    });
  }

  function doRecovery() {
    if (!el.nova.value || el.nova.value.length < 6) {
      el.loginMsg.textContent = 'A nova senha precisa ter pelo menos 6 letras/números.'; el.loginMsg.className = 'msg err'; return;
    }
    el.loginBtn.disabled = true; el.loginBtn.textContent = 'Salvando...';
    sb.auth.updateUser({ password: el.nova.value }).then(function (r) {
      if (r.error) {
        el.loginMsg.textContent = 'Não consegui salvar: ' + r.error.message;
        el.loginMsg.className = 'msg err'; el.loginBtn.disabled = false; el.loginBtn.textContent = 'Salvar nova senha'; return;
      }
      iniciarApp();
    });
  }

  function traduzErroLogin(m) {
    if (/invalid login/i.test(m)) return 'Email ou senha incorretos.';
    if (/email not confirmed/i.test(m)) return 'Este email ainda não foi confirmado.';
    return 'Não consegui entrar: ' + m;
  }

  /* ---------- Carregar dados ---------- */
  function iniciarApp() {
    el.login.classList.add('hide');
    el.app.classList.remove('hide');
    el.view.innerHTML = '<div class="loading">Carregando o painel...</div>';
    carregarTudo().then(function () {
      if (!location.hash) location.hash = '#/painel';
      else roteador();
    }).catch(function (err) {
      el.view.innerHTML = '<div class="empty"><div class="big">Ops, algo deu errado ao carregar.</div>' +
        '<div>' + escapeHtml(err.message || String(err)) + '</div></div>';
    });
  }

  function carregarTudo() {
    return sb.auth.getUser().then(function (u) {
      var uid = u.data.user.id;
      return sb.from('profiles').select('id,nome,perfil,cliente_id,fazenda_id').eq('id', uid).single();
    }).then(function (r) {
      if (r.error) throw r.error;
      state.profile = r.data;
      el.topWho.innerHTML = '<b>' + escapeHtml(r.data.nome) + '</b>' + perfilLabel(r.data.perfil);
      return Promise.all([
        sb.from('clientes').select('nome').eq('id', state.profile.cliente_id).single(),
        sb.from('fazendas').select('id,nome').order('nome'),
        sb.from('tratores').select('id,fazenda_id,numero,modelo,implemento_tipo,roda_2_turnos,roda_2_turnos_vigencia'),
        sb.from('pendencias')
          .select('id,fazenda_id,trator_id,item_id,gravidade_base,prazo,aberta_em,observacao,status,' +
            'itens(descricao,codigo,categoria,numero_ficha),tratores(numero,implemento_tipo)')
          .eq('status', 'aberta'),
        sb.from('itens')
          .select('id,codigo,descricao,categoria,gravidade,prazo_dias,numero_ficha')
          .order('categoria').order('numero_ficha')
      ]);
    }).then(function (res) {
      state.clienteNome = res[0].data ? res[0].data.nome : '';
      el.topClient.textContent = state.clienteNome;
      state.fazendas = res[1].data || [];
      state.tratores = res[2].data || [];
      state.pendencias = res[3].data || [];
      state.itens = res[4].data || [];
    });
  }

  // Recarrega itens + pendencias do banco (usado depois de mudar a gravidade,
  // para o efeito retroativo aparecer na hora nas telas).
  function recarregarGravidade() {
    return Promise.all([
      sb.from('itens').select('id,codigo,descricao,categoria,gravidade,prazo_dias,numero_ficha')
        .order('categoria').order('numero_ficha'),
      sb.from('pendencias')
        .select('id,fazenda_id,trator_id,item_id,gravidade_base,prazo,aberta_em,observacao,status,' +
          'itens(descricao,codigo,categoria),tratores(numero,implemento_tipo)')
        .eq('status', 'aberta')
    ]).then(function (res) {
      state.itens = res[0].data || [];
      state.pendencias = res[1].data || [];
    });
  }

  function podeMudarGravidade() {
    return state.profile && ['dono', 'gerente_geral', 'provedor'].indexOf(state.profile.perfil) >= 0;
  }
  // quem pode ligar/desligar "2 turnos": dono/chefe de frotas (qualquer fazenda) e o gerente da própria fazenda
  function podeTrocarTurnos(fazendaId) {
    if (!state.profile) return false;
    var p = state.profile.perfil;
    if (['dono', 'gerente_geral', 'provedor'].indexOf(p) >= 0) return true;
    return p === 'gerente_fazenda' && state.profile.fazenda_id === fazendaId;
  }

  /* ---------- Janela do sistema (confirmar / avisar) ---------- */
  function fecharModal() {
    var m = document.getElementById('modal');
    m.classList.add('hide');
    document.getElementById('modal-ok').onclick = null;
    document.getElementById('modal-cancel').onclick = null;
    m.onclick = null;
  }
  function confirmar(titulo, texto, textoOk, onOk) {
    var m = document.getElementById('modal');
    document.getElementById('modal-title').textContent = titulo;
    document.getElementById('modal-text').textContent = texto;
    var ok = document.getElementById('modal-ok'); ok.textContent = textoOk || 'Confirmar';
    var cancel = document.getElementById('modal-cancel'); cancel.classList.remove('hide'); cancel.textContent = 'Cancelar';
    m.classList.remove('hide');
    ok.onclick = function () { fecharModal(); if (onOk) onOk(); };
    cancel.onclick = fecharModal;
    m.onclick = function (e) { if (e.target === m) fecharModal(); };
  }
  function alerta(texto) {
    var m = document.getElementById('modal');
    document.getElementById('modal-title').textContent = 'Aviso';
    document.getElementById('modal-text').textContent = texto;
    var ok = document.getElementById('modal-ok'); ok.textContent = 'Entendi';
    document.getElementById('modal-cancel').classList.add('hide');
    m.classList.remove('hide');
    ok.onclick = fecharModal;
    m.onclick = function (e) { if (e.target === m) fecharModal(); };
  }

  function perfilLabel(p) {
    var m = { provedor: 'Provedor', dono: 'Dono', gerente_geral: 'Chefe de frotas', gerente_fazenda: 'Gerente de fazenda', administrador: 'Administrador' };
    return m[p] || p;
  }

  /* ---------- Cálculo de urgência ---------- */
  function resumoFazenda(fid) {
    var ps = state.pendencias.filter(function (p) { return p.fazenda_id === fid; });
    var g = 0, m = 0, l = 0, atras = 0, graveAtras = 0, pior = null;
    ps.forEach(function (p) {
      if (p.gravidade_base === 'grave') g++;
      else if (p.gravidade_base === 'medio') m++;
      else l++;
      var d = diasRestantes(p.prazo);
      if (d !== null) {
        if (d < 0) { atras++; if (p.gravidade_base === 'grave') graveAtras++; }
        if (pior === null || d < pior) pior = d;
      }
    });
    var estado, label;
    if (ps.length === 0) { estado = 'ok'; label = 'Tudo certo'; }
    else if (graveAtras > 0) { estado = 'critico'; label = 'Crítico'; }
    else if (g > 0 || atras > 0) { estado = 'atencao'; label = 'Atenção'; }
    else { estado = 'emdia'; label = 'Em dia'; }
    return { total: ps.length, g: g, m: m, l: l, atras: atras, graveAtras: graveAtras, pior: pior, estado: estado, label: label };
  }

  function pesoEstado(e) { return { critico: 0, atencao: 1, emdia: 2, ok: 3 }[e]; }

  /* ---------- Roteador ---------- */
  window.addEventListener('hashchange', roteador);

  function roteador() {
    var h = location.hash || '#/painel';
    var parts = h.replace('#/', '').split('/');
    if (parts[0] === 'fazenda' && parts[1]) return viewFazenda(parts[1]);
    if (parts[0] === 'trator' && parts[1]) return viewTrator(parts[1]);
    if (parts[0] === 'pendencia' && parts[1]) return viewPendencia(parts[1]);
    if (parts[0] === 'enviar') return viewEnviar();
    if (parts[0] === 'conferir') { if (parts[1]) return viewConferencia(parts[1]); return viewConferir(); }
    if (parts[0] === 'config') {
      if (parts[1] === 'item' && parts[2]) return viewItemGravidade(parts[2]);
      if (parts[1] === 'gravidade') return viewItensGravidade();
      if (['fazendas', 'tratores', 'operadores', 'usuarios'].indexOf(parts[1]) >= 0) return viewConfigLista(parts[1]);
      return viewConfigMenu();
    }
    return viewPainel();
  }

  /* ---------- Tela: Painel ---------- */
  function viewPainel() {
    var totalAbertas = state.pendencias.length;
    var totalGraves = state.pendencias.filter(function (p) { return p.gravidade_base === 'grave'; }).length;
    var totalAtras = state.pendencias.filter(function (p) { var d = diasRestantes(p.prazo); return d !== null && d < 0; }).length;

    var resumos = state.fazendas.map(function (f) {
      var r = resumoFazenda(f.id); r.id = f.id; r.nome = f.nome; return r;
    }).sort(function (a, b) {
      if (pesoEstado(a.estado) !== pesoEstado(b.estado)) return pesoEstado(a.estado) - pesoEstado(b.estado);
      if (b.g !== a.g) return b.g - a.g;
      if (b.atras !== a.atras) return b.atras - a.atras;
      return b.total - a.total;
    });
    var fazCriticas = resumos.filter(function (r) { return r.estado === 'critico'; }).length;

    var html = '';
    html += '<div class="section-title">Visão geral</div>';
    html += '<div class="kpis">' +
      kpi('Pendências abertas', totalAbertas, '', '') +
      kpi('Graves', totalGraves, 'grave', 'prazo de 2 dias') +
      kpi('Atrasadas', totalAtras, 'atraso', 'passaram do prazo') +
      kpi('Fazendas críticas', fazCriticas, '', 'de ' + state.fazendas.length + ' fazendas') +
      '</div>';

    html += '<div class="section-title">Fazendas por urgência</div>';
    if (!resumos.length) {
      html += '<div class="empty"><div class="big">Nenhuma fazenda cadastrada ainda.</div></div>';
    } else {
      html += '<div class="cards">';
      resumos.forEach(function (r) { html += cardFazenda(r); });
      html += '</div>';
    }
    el.view.innerHTML = html;
    bindCards();
  }

  function kpi(label, value, cls, foot) {
    return '<div class="kpi ' + cls + '"><div class="label">' + label + '</div>' +
      '<div class="value">' + value + '</div>' +
      '<div class="foot">' + (foot || '&nbsp;') + '</div></div>';
  }

  function cardFazenda(r) {
    return '<div class="card s-' + r.estado + '" data-go="#/fazenda/' + r.id + '">' +
      '<div class="edge"></div>' +
      '<div class="card-head">' +
        '<div><div class="card-name">' + escapeHtml(r.nome) + '</div>' +
          '<div class="card-meta">' + r.total + (r.total === 1 ? ' pendência aberta' : ' pendências abertas') + '</div></div>' +
        pill(r.estado, r.label) +
      '</div>' +
      '<div class="sev-row">' +
        sevBox('g', r.g, 'graves') + sevBox('m', r.m, 'médios') + sevBox('l', r.l, 'leves') +
      '</div>' +
      '<div class="card-foot"><span>' + (r.atras ? r.atras + (r.atras === 1 ? ' atrasada' : ' atrasadas') : 'Nenhuma atrasada') + '</span>' +
        prazoResumo(r.pior) + '</div>' +
      '</div>';
  }

  function sevBox(c, n, t) {
    return '<div class="sev ' + c + '"><span class="n">' + n + '</span><span class="t">' + t + '</span></div>';
  }

  function pill(estado, label) {
    return '<span class="pill ' + estado + '"><span class="dot"></span>' + label + '</span>';
  }

  function prazoResumo(pior) {
    if (pior === null) return '<span class="prazo">—</span>';
    if (pior < 0) return '<span class="prazo late">Atraso de ' + (-pior) + (pior === -1 ? ' dia' : ' dias') + '</span>';
    if (pior === 0) return '<span class="prazo soon">Vence hoje</span>';
    if (pior <= 2) return '<span class="prazo soon">Vence em ' + pior + (pior === 1 ? ' dia' : ' dias') + '</span>';
    return '<span class="prazo">Vence em ' + pior + ' dias</span>';
  }

  /* ---------- Tela: Fazenda ---------- */
  function viewFazenda(fid) {
    var f = find(state.fazendas, fid);
    if (!f) { location.hash = '#/painel'; return; }
    var r = resumoFazenda(fid);
    var trats = state.tratores.filter(function (t) { return t.fazenda_id === fid; })
      .sort(function (a, b) { return resumoTratorPeso(b.id) - resumoTratorPeso(a.id); });

    var html = crumb([['#/painel', 'Painel'], [null, f.nome]]);
    html += '<div class="trator-head">' +
      '<div class="info"><div class="mdl" style="font-size:22px;font-family:Rajdhani,sans-serif;font-weight:700;letter-spacing:.5px">' + escapeHtml(f.nome) + '</div></div>' +
      pill(r.estado, r.label) + '</div>';
    html += '<div class="section-title">Tratores (' + trats.length + ')</div>';
    if (!trats.length) {
      html += '<div class="empty"><div class="big">Nenhum trator nesta fazenda.</div></div>';
    } else {
      html += '<div class="cards">';
      trats.forEach(function (t) { html += cardTrator(t); });
      html += '</div>';
    }
    el.view.innerHTML = html;
    bindCards();
  }

  function resumoTrator(tid) {
    var ps = state.pendencias.filter(function (p) { return p.trator_id === tid; });
    var g = 0, m = 0, l = 0, pior = null;
    ps.forEach(function (p) {
      if (p.gravidade_base === 'grave') g++; else if (p.gravidade_base === 'medio') m++; else l++;
      var d = diasRestantes(p.prazo); if (d !== null && (pior === null || d < pior)) pior = d;
    });
    return { total: ps.length, g: g, m: m, l: l, pior: pior };
  }
  function resumoTratorPeso(tid) {
    var r = resumoTrator(tid);
    var late = (r.pior !== null && r.pior < 0) ? 100 : 0;
    return late + r.g * 10 + r.m * 3 + r.l;
  }

  function cardTrator(t) {
    var r = resumoTrator(t.id);
    var estado = r.total === 0 ? 'ok' : (r.pior !== null && r.pior < 0 && r.g > 0 ? 'critico' : (r.g > 0 || (r.pior !== null && r.pior < 0) ? 'atencao' : 'emdia'));
    return '<div class="card s-' + estado + '" data-go="#/trator/' + t.id + '">' +
      '<div class="edge"></div>' +
      '<div class="card-head" style="align-items:center">' +
        '<div class="plate"><span class="lbl">Trator</span><span class="no">' + escapeHtml(t.numero) + '</span></div>' +
        (r.total ? '<span class="card-meta">' + r.total + (r.total === 1 ? ' pendência' : ' pendências') + '</span>' : pill('ok', 'Tudo certo')) +
      '</div>' +
      '<div class="card-meta" style="padding-left:10px;margin-top:10px">' + escapeHtml(t.modelo || '') +
        ' · <span style="text-transform:capitalize">' + escapeHtml(t.implemento_tipo || '') + '</span>' +
        (t.roda_2_turnos ? ' · <span class="tag">2 turnos</span>' : '') + '</div>' +
      (r.total ? '<div class="sev-row">' + sevBox('g', r.g, 'graves') + sevBox('m', r.m, 'médios') + sevBox('l', r.l, 'leves') + '</div>' +
        '<div class="card-foot"><span>&nbsp;</span>' + prazoResumo(r.pior) + '</div>' : '') +
      '</div>';
  }

  /* ---------- Tela: Trator ---------- */
  function viewTrator(tid) {
    var t = find(state.tratores, tid);
    if (!t) { location.hash = '#/painel'; return; }
    var f = find(state.fazendas, t.fazenda_id);
    var ps = state.pendencias.filter(function (p) { return p.trator_id === tid; });

    var html = crumb([['#/painel', 'Painel'], ['#/fazenda/' + t.fazenda_id, f ? f.nome : 'Fazenda'], [null, 'Trator ' + t.numero]]);
    html += '<div class="trator-head">' +
      '<div class="plate"><span class="lbl">Trator</span><span class="no">' + escapeHtml(t.numero) + '</span></div>' +
      '<div class="info"><div class="mdl">' + escapeHtml(t.modelo || '') + '</div>' +
        '<div class="imp">' + escapeHtml(t.implemento_tipo || '') + (t.roda_2_turnos ? ' · roda em 2 turnos' : '') + '</div></div>' +
      '</div>';

    if (podeTrocarTurnos(t.fazenda_id)) {
      var novo = t.roda_2_turnos ? '0' : '1';
      html += '<div class="turnos-box">' +
        '<div class="tb-info"><b>Turnos:</b> ' + (t.roda_2_turnos ? 'roda em 2 turnos (manhã e noite)' : 'roda em 1 turno') +
          (t.roda_2_turnos_vigencia ? ' <span class="tb-vig">· a partir de ' + formatBr(t.roda_2_turnos_vigencia) + '</span>' : '') + '</div>' +
        '<button class="btn btn-ghost btn-turnos" data-id="' + t.id + '" data-novo="' + novo + '">' +
          (t.roda_2_turnos ? 'Passar para 1 turno' : 'Passar para 2 turnos') + '</button>' +
        '</div>';
    }

    html += '<div class="section-title">Pendências abertas (' + ps.length + ')</div>';
    if (!ps.length) {
      html += '<div class="empty"><div class="big">Nenhuma pendência aberta 👍</div><div>Este trator está em dia.</div></div>';
    } else {
      // agrupa por máquina (categoria do item): Trator primeiro, depois o implemento
      var mapa = {};
      ps.forEach(function (p) { var c = (p.itens && p.itens.categoria) || 'outros'; (mapa[c] || (mapa[c] = [])).push(p); });
      var grupos = Object.keys(mapa).sort(function (a, b) { var d = catOrdem(a) - catOrdem(b); return d !== 0 ? d : a.localeCompare(b); });
      grupos.forEach(function (c) {
        var lista = mapa[c].slice().sort(porChecklist(
          function (p) { return (p.itens && p.itens.categoria) || ''; },
          function (p) { return (p.itens && p.itens.numero_ficha) || 0; }
        ));
        html += '<div class="mgroup"><span class="mg-ico">' + catIcon(c) + '</span>' +
          '<span class="mg-name">' + escapeHtml(catNome(c)) + '</span>' +
          '<span class="mg-count">' + lista.length + (lista.length === 1 ? ' pendência' : ' pendências') + '</span></div>';
        lista.forEach(function (p) { html += pendRow(p); });
      });
    }
    el.view.innerHTML = html;
    bindCards();
    var bt = document.querySelector('.btn-turnos');
    if (bt) bt.addEventListener('click', function () { trocar2Turnos(bt.getAttribute('data-id'), bt.getAttribute('data-novo') === '1'); });
    // botão "Marcar resolvido" no próprio cartão (sem abrir o detalhe)
    Array.prototype.forEach.call(document.querySelectorAll('.btn-resolver'), function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var id = b.getAttribute('data-id');
        var p = find(state.pendencias, id);
        confirmar('Marcar como resolvido?',
          'A pendência "' + ((p && p.itens && p.itens.descricao) || 'item') + '" sai da lista de abertas. Você consegue ver depois no histórico.',
          'Sim, resolvido',
          function () { resolverPendencia(id); });
      });
    });
  }

  function prazoTag(prazo) {
    var d = diasRestantes(prazo);
    if (d === null) return '<span class="prazo-tag">Sem prazo</span>';
    if (d < 0) return '<span class="prazo-tag late">Atrasada<small>há ' + (-d) + (d === -1 ? ' dia' : ' dias') + '</small></span>';
    if (d === 0) return '<span class="prazo-tag soon">Vence hoje<small>último dia</small></span>';
    if (d <= 2) return '<span class="prazo-tag soon">No prazo<small>vence em ' + d + (d === 1 ? ' dia' : ' dias') + '</small></span>';
    return '<span class="prazo-tag ok">No prazo<small>vence em ' + d + ' dias</small></span>';
  }

  // linha da pendência na tela do trator: clicável, abre o detalhe
  function pendRow(p) {
    var c = gravClass(p.gravidade_base);
    var it = p.itens || {};
    return '<div class="pend ' + c + '" data-go="#/pendencia/' + p.id + '">' +
      '<div class="pend-top"><div>' +
        '<div class="pend-desc">' + escapeHtml(it.descricao || '(item)') + '</div>' +
        '<div class="pend-sub">Item ' + escapeHtml(it.codigo || '') + ' · aberta em ' + formatBr(p.aberta_em) + '</div>' +
      '</div><span class="gpill ' + c + '">' + gravLabel(p.gravidade_base) + '</span><span class="chev">›</span></div>' +
      '<div class="pend-foot">' + prazoTag(p.prazo) +
        '<button class="btn btn-ghost btn-resolver" data-id="' + p.id + '">Marcar resolvido</button>' +
      '</div></div>';
  }

  /* ---------- Tela: Detalhe da pendência ---------- */
  function viewPendencia(id) {
    var p = find(state.pendencias, id);
    if (!p) { location.hash = '#/painel'; return; }
    var t = find(state.tratores, p.trator_id);
    var f = find(state.fazendas, p.fazenda_id);
    var it = p.itens || {};
    var c = gravClass(p.gravidade_base);

    var html = crumb([['#/painel', 'Painel'],
      ['#/fazenda/' + p.fazenda_id, f ? f.nome : 'Fazenda'],
      ['#/trator/' + p.trator_id, t ? 'Trator ' + t.numero : 'Trator'],
      [null, 'Pendência']]);

    html += '<div class="det">' +
      '<div class="det-h"><div>' +
        '<div class="det-code">Item ' + escapeHtml(it.codigo || '') + ' · ' + escapeHtml(catNome(it.categoria)) + '</div>' +
        '<div class="det-desc">' + escapeHtml(it.descricao || '(item)') + '</div>' +
      '</div><span class="gpill ' + c + '">' + gravLabel(p.gravidade_base) + '</span></div>' +
      '<div style="margin-top:12px">' + prazoTag(p.prazo) + '</div>' +
      '<div class="det-grid">' +
        detRow('Apontado por', '<span id="det-apont" class="muted">Carregando...</span>') +
        detRow('Observação', p.observacao ? '"' + escapeHtml(p.observacao) + '"' : '<span class="muted">Sem observação.</span>') +
        detRow('Aberta em', formatBr(p.aberta_em)) +
        detRow('Histórico de gravidade', '<span id="det-hist" class="muted">Carregando...</span>') +
        '<div class="det-row" style="flex-direction:column;gap:8px"><span class="k">Foto da ficha</span><div id="det-foto"></div></div>' +
      '</div>' +
      '<button class="btn btn-primary det-resolver" style="margin-top:16px" data-id="' + p.id + '">Marcar como resolvido</button>' +
    '</div>';

    el.view.innerHTML = html;
    bindCards();
    document.querySelector('.det-resolver').addEventListener('click', function () {
      confirmar('Marcar como resolvido?',
        'A pendência "' + (it.descricao || 'item') + '" sai da lista de abertas. Você consegue ver depois no histórico.',
        'Sim, resolvido',
        function () { resolverPendencia(id, function () { location.hash = '#/trator/' + p.trator_id; }); });
    });

    carregarDetalhe(p);
  }

  function detRow(k, v) {
    return '<div class="det-row"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>';
  }

  // busca histórico de gravidade + de onde a pendência veio (ficha/operador/turno/foto)
  function carregarDetalhe(p) {
    // histórico de gravidade do item
    sb.from('item_gravidade_hist').select('gravidade_antiga,gravidade_nova,alterado_em,profiles(nome)')
      .eq('item_id', p.item_id).order('alterado_em', { ascending: false })
      .then(function (r) {
        var box = document.getElementById('det-hist'); if (!box) return;
        var rows = r.data || [];
        if (!rows.length) { box.className = 'muted'; box.textContent = 'Nenhuma mudança — segue a régua padrão (' + gravLabel(p.gravidade_base) + ').'; return; }
        box.className = '';
        box.innerHTML = rows.map(function (h) {
          var quem = h.profiles && h.profiles.nome ? h.profiles.nome : 'alguém';
          return 'De <b>' + gravLabel(h.gravidade_antiga) + '</b> para <b>' + gravLabel(h.gravidade_nova) + '</b> · ' +
            escapeHtml(quem) + ' · ' + formatBr((h.alterado_em || '').slice(0, 10));
        }).join('<br>');
      });

    // de qual ficha veio (operador, turno, observação, foto) — vazio até a Etapa 3
    sb.from('marcacoes').select('observacao,fichas!inner(turno,semana_inicio,foto_path,trator_id,operadores(nome))')
      .eq('item_id', p.item_id).eq('fichas.trator_id', p.trator_id)
      .then(function (r) {
        var ap = document.getElementById('det-apont');
        var fo = document.getElementById('det-foto');
        var rows = (r && !r.error && r.data) ? r.data : [];
        if (ap) {
          if (!rows.length) { ap.className = 'muted'; ap.textContent = 'Virá da ficha quando ela for enviada por foto (Etapa 3).'; }
          else {
            ap.className = '';
            ap.innerHTML = rows.map(function (m) {
              var fi = m.fichas || {};
              var op = fi.operadores && fi.operadores.nome ? fi.operadores.nome : 'Operador';
              var tur = { manha: 'manhã', noite: 'noite', unico: 'turno único' }[fi.turno] || fi.turno || '';
              return escapeHtml(op) + (tur ? '<span class="turno">' + tur + '</span>' : '');
            }).join('<br>');
          }
        }
        if (fo) {
          var comFoto = rows.filter(function (m) { return m.fichas && m.fichas.foto_path; });
          if (!comFoto.length) {
            fo.innerHTML = '<div class="foto"><div class="ph">📷</div><div class="ft">Sem foto ainda' +
              '<small>Aparece quando a ficha for enviada por foto (Etapa 3).</small></div></div>';
          } else {
            fo.innerHTML = comFoto.map(function (m) {
              return '<div class="foto"><div class="ph">📷</div><div class="ft">Ficha ' + escapeHtml(m.fichas.semana_inicio || '') +
                '<small>Toque para abrir.</small></div></div>';
            }).join('');
          }
        }
      });
  }

  function resolverPendencia(id, aoTerminar) {
    var hojeStr = new Date().toISOString().slice(0, 10);
    sb.from('pendencias').update({ status: 'resolvida', resolvida_em: hojeStr, resolvida_por: state.profile.id })
      .eq('id', id).then(function (r) {
        if (r.error) { alerta('Não consegui marcar como resolvido: ' + r.error.message); return; }
        state.pendencias = state.pendencias.filter(function (p) { return p.id !== id; });
        if (aoTerminar) aoTerminar(); else roteador();
      });
  }

  /* ---------- Task 9: ligar/desligar "2 turnos" (vale a partir da próxima semana) ---------- */
  function trocar2Turnos(tratorId, valor) {
    var t = find(state.tratores, tratorId);
    if (!t) return;
    var vig = toISODate(proximaSegunda());
    confirmar(valor ? 'Passar para 2 turnos?' : 'Voltar para 1 turno?',
      'A mudança passa a valer a partir de ' + formatBr(vig) + ' (início da próxima semana). A semana atual não muda.',
      'Confirmar',
      function () {
        sb.from('tratores').update({ roda_2_turnos: valor, roda_2_turnos_vigencia: vig }).eq('id', tratorId).then(function (r) {
          if (r.error) { alerta('Não consegui salvar: ' + r.error.message); return; }
          t.roda_2_turnos = valor; t.roda_2_turnos_vigencia = vig;
          viewTrator(tratorId);
        });
      });
  }

  /* ---------- Ordem do checklist (vale para TODAS as listas) ---------- */
  // Trator primeiro; depois os implementos na ordem da ficha; Quinzenal por último.
  var CAT_ORDER = ['trator', 'pulverizador', 'podadeira', 'rocadeira', 'transbordo', 'adubadeira', 'barra_herbicida', 'quinzenal'];
  var CAT_NOMES = {
    trator: 'Trator', pulverizador: 'Pulverizador', podadeira: 'Podadeira', rocadeira: 'Roçadeira',
    transbordo: 'Transbordo', adubadeira: 'Adubadeira', barra_herbicida: 'Barra de Herbicida', quinzenal: 'Quinzenal'
  };
  function catNome(c) {
    if (!c) return 'Outros';
    return CAT_NOMES[c] || (c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, ' '));
  }
  function catIcon(c) { return c === 'trator' ? '🚜' : (c === 'quinzenal' ? '🗓️' : '🧰'); }
  function catOrdem(c) { var i = CAT_ORDER.indexOf(c); return i < 0 ? 99 : i; }
  // comparador genérico: recebe como pegar a categoria e o nº da ficha de cada item/pendência
  function porChecklist(getCat, getNf) {
    return function (a, b) {
      var d = catOrdem(getCat(a)) - catOrdem(getCat(b));
      return d !== 0 ? d : ((getNf(a) || 0) - (getNf(b) || 0));
    };
  }
  function pendsDoItem(itemId) {
    return state.pendencias.filter(function (p) { return p.item_id === itemId; }).length;
  }

  /* ---------- Configurações ---------- */
  function gravLabel(g) { return { grave: 'Grave', medio: 'Médio', leve: 'Leve' }[g] || g; }
  function gravClass(g) { return { grave: 'g', medio: 'm', leve: 'l' }[g] || 'l'; }
  function gravPrazo(g) { return { grave: 2, medio: 7, leve: 14 }[g]; }

  function viewConfigMenu() {
    var secoes = [
      ['gravidade', 'Itens e gravidade', state.itens.length + ' itens · mudar gravidade e prazo', true],
      ['fazendas', 'Fazendas', state.fazendas.length + ' cadastradas', false],
      ['tratores', 'Tratores e implementos', state.tratores.length + ' cadastrados', false],
      ['operadores', 'Operadores', 'Lista por fazenda', false],
      ['usuarios', 'Usuários (acesso)', 'Quem entra no sistema', false]
    ];
    var html = crumb([['#/painel', 'Painel'], [null, 'Configurações']]);
    html += '<div class="section-title">Configurações</div>';
    html += '<div class="cards">';
    secoes.forEach(function (s) {
      html += '<div class="card cfg-card" data-go="#/config/' + s[0] + '">' +
        '<div class="card-head"><div><div class="card-name">' + escapeHtml(s[1]) + '</div>' +
        '<div class="card-meta">' + escapeHtml(s[2]) + '</div></div>' +
        (s[3] ? '<span class="gpill m">Editável</span>' : '<span class="tag">Consulta</span>') +
        '</div></div>';
    });
    html += '</div>';
    html += '<div class="cfg-note">Por enquanto, só a gravidade dos itens é editável aqui. O cadastro de fazendas, tratores, operadores e usuários vem numa próxima etapa — esta tela serve para consultar.</div>';
    html += '<div class="cfg-logout"><button id="cfg-sair" class="btn btn-ghost">Sair da conta</button></div>';
    el.view.innerHTML = html;
    bindCards();
    var cs = document.getElementById('cfg-sair');
    if (cs) cs.addEventListener('click', function () {
      sb.auth.signOut().then(function () { location.reload(); });
    });
  }

  function viewItensGravidade() {
    var html = crumb([['#/painel', 'Painel'], ['#/config', 'Configurações'], [null, 'Itens e gravidade']]);
    html += '<div class="section-title">Itens do checklist (' + state.itens.length + ')</div>';
    if (!state.itens.length) {
      html += '<div class="empty"><div class="big">Nenhum item carregado.</div></div>';
      el.view.innerHTML = html; return;
    }
    html += '<div class="cfg-sub">Toque num grupo para abrir. Dentro, toque num item para mudar a gravidade.</div>';

    // agrupa por categoria
    var mapa = {};
    state.itens.forEach(function (it) {
      var c = it.categoria || 'outros';
      (mapa[c] || (mapa[c] = [])).push(it);
    });
    // ordem dos grupos = ordem do checklist; grupos desconhecidos vão para o fim
    var grupos = Object.keys(mapa).sort(function (a, b) {
      var d = catOrdem(a) - catOrdem(b);
      return d !== 0 ? d : a.localeCompare(b);
    });

    grupos.forEach(function (c) {
      var itens = mapa[c].slice().sort(function (a, b) { return (a.numero_ficha || 0) - (b.numero_ficha || 0); });
      var abertas = itens.reduce(function (s, it) { return s + pendsDoItem(it.id); }, 0);
      html += '<div class="acc" data-cat="' + escapeHtml(c) + '">';
      html += '<button class="acc-head"><span class="acc-ico">' + catIcon(c) + '</span>' +
        '<span class="acc-name">' + escapeHtml(catNome(c)) + '</span>' +
        '<span class="acc-meta">' + itens.length + ' itens' +
        (abertas ? ' · <b class="acc-ab">' + abertas + ' aberta' + (abertas === 1 ? '' : 's') + '</b>' : '') + '</span>' +
        '<span class="acc-chev">▸</span></button>';
      html += '<div class="acc-body"><div class="ilist">';
      itens.forEach(function (it) {
        var np = pendsDoItem(it.id);
        html += '<div class="irow" data-go="#/config/item/' + it.id + '">' +
          '<div class="icode">' + escapeHtml(it.codigo) + '</div>' +
          '<div class="idesc">' + escapeHtml(it.descricao) +
          (np ? '<span class="ipend">' + np + (np === 1 ? ' pendência aberta' : ' pendências abertas') + '</span>' : '') +
          '</div>' +
          '<span class="gpill ' + gravClass(it.gravidade) + '">' + gravLabel(it.gravidade) + '</span>' +
          '</div>';
      });
      html += '</div></div></div>';
    });
    el.view.innerHTML = html;
    bindCards();
    // sanfona: abre/fecha cada grupo ao tocar no cabeçalho (começam todos fechados)
    Array.prototype.forEach.call(document.querySelectorAll('.acc-head'), function (h) {
      h.addEventListener('click', function () { h.parentNode.classList.toggle('open'); });
    });
  }

  function viewItemGravidade(id) {
    var it = find(state.itens, id);
    if (!it) { location.hash = '#/config/gravidade'; return; }
    var pode = podeMudarGravidade();
    var abertas = state.pendencias.filter(function (p) { return p.item_id === id; }).length;

    var html = crumb([['#/painel', 'Painel'], ['#/config', 'Configurações'], ['#/config/gravidade', 'Itens'], [null, it.codigo]]);
    html += '<div class="item-head">' +
      '<div class="plate"><span class="lbl">Item</span><span class="no" style="font-size:20px">' + escapeHtml(it.codigo) + '</span></div>' +
      '<div class="info"><div class="mdl">' + escapeHtml(it.descricao) + '</div>' +
      '<div class="imp">' + escapeHtml(catNome(it.categoria)) + (it.numero_ficha ? ' · nº ' + it.numero_ficha + ' na ficha' : '') +
      ' · ' + abertas + (abertas === 1 ? ' pendência aberta' : ' pendências abertas') + '</div></div></div>';

    html += '<div class="section-title">Gravidade</div>';
    html += '<div class="grav-pick">';
    ['grave', 'medio', 'leve'].forEach(function (g) {
      var on = it.gravidade === g ? ' on' : '';
      html += '<button class="grav-opt ' + gravClass(g) + on + '" data-grav="' + g + '"' + (pode ? '' : ' disabled') + '>' +
        '<span class="gl">' + gravLabel(g) + '</span>' +
        '<span class="gp">prazo de ' + gravPrazo(g) + (gravPrazo(g) === 1 ? ' dia' : ' dias') + '</span>' +
        '</button>';
    });
    html += '</div>';
    html += '<div id="grav-msg" class="grav-msg"></div>';

    if (pode) {
      html += '<div class="cfg-warn">⚠ Vale para <b>todas as fazendas</b> deste cliente. As <b>pendências abertas</b> deste item também passam a valer a nova gravidade e o novo prazo.</div>';
    } else {
      html += '<div class="cfg-note">Só o <b>dono</b> ou o <b>chefe de frotas</b> podem mudar a gravidade. Você está só consultando.</div>';
    }

    html += '<div class="section-title">Histórico de mudanças</div>';
    html += '<div id="grav-hist" class="hist"><div class="loading" style="padding:18px">Carregando...</div></div>';

    el.view.innerHTML = html;
    bindCards();

    if (pode) {
      Array.prototype.forEach.call(document.querySelectorAll('.grav-opt'), function (b) {
        b.addEventListener('click', function () { mudarGravidade(id, b.getAttribute('data-grav')); });
      });
    }
    carregarHistorico(id);
  }

  function carregarHistorico(id) {
    sb.from('item_gravidade_hist')
      .select('gravidade_antiga,gravidade_nova,alterado_em,profiles(nome)')
      .eq('item_id', id).order('alterado_em', { ascending: false })
      .then(function (r) {
        var box = document.getElementById('grav-hist');
        if (!box) return;
        var rows = r.data || [];
        if (!rows.length) { box.innerHTML = '<div class="hist-empty">Nenhuma mudança registrada ainda.</div>'; return; }
        box.innerHTML = rows.map(function (h) {
          var quem = h.profiles && h.profiles.nome ? h.profiles.nome : 'alguém';
          return '<div class="hist-row">De <b>' + gravLabel(h.gravidade_antiga) + '</b> para <b>' + gravLabel(h.gravidade_nova) + '</b>' +
            '<span class="hist-sub">por ' + escapeHtml(quem) + ' · ' + formatBr((h.alterado_em || '').slice(0, 10)) + '</span></div>';
        }).join('');
      });
  }

  function mudarGravidade(itemId, nova) {
    var it = find(state.itens, itemId);
    if (!it || it.gravidade === nova) return;
    confirmar('Mudar gravidade para ' + gravLabel(nova) + '?',
      'Item "' + it.descricao + '". Vale para todas as fazendas deste cliente, e as pendências abertas deste item também passam a valer o novo prazo.',
      'Mudar gravidade',
      function () {
        var box = document.getElementById('grav-msg');
        if (box) { box.className = 'grav-msg'; box.textContent = 'Salvando...'; }
        sb.rpc('set_gravidade_item', { p_item_id: itemId, p_nova: nova }).then(function (r) {
          if (r.error) {
            var b = document.getElementById('grav-msg');
            if (b) { b.className = 'grav-msg err'; b.textContent = traduzErroGrav(r.error.message); }
            return;
          }
          recarregarGravidade().then(function () {
            viewItemGravidade(itemId);
            var b = document.getElementById('grav-msg');
            if (b) { b.className = 'grav-msg ok'; b.textContent = 'Pronto! Gravidade atualizada e as pendências abertas foram recalculadas.'; }
          });
        });
      });
  }

  function traduzErroGrav(m) {
    if (/permiss/i.test(m)) return 'Você não tem permissão para mudar a gravidade (só dono/chefe de frotas).';
    return 'Não consegui salvar: ' + m;
  }

  function viewConfigLista(tipo) {
    var titulos = { fazendas: 'Fazendas', tratores: 'Tratores e implementos', operadores: 'Operadores', usuarios: 'Usuários (acesso)' };
    function moldura(conteudo) {
      var html = crumb([['#/painel', 'Painel'], ['#/config', 'Configurações'], [null, titulos[tipo]]]);
      html += '<div class="section-title">' + titulos[tipo] + '</div>' + conteudo +
        '<div class="cfg-note">Consulta por enquanto. O cadastro (incluir/editar/remover) vem numa próxima etapa.</div>';
      el.view.innerHTML = html; bindCards();
    }
    function nomeFaz(fid) { var f = find(state.fazendas, fid); return f ? f.nome : '—'; }

    if (tipo === 'fazendas') {
      var linhas = state.fazendas.map(function (f) {
        var nt = state.tratores.filter(function (t) { return t.fazenda_id === f.id; }).length;
        var np = state.pendencias.filter(function (p) { return p.fazenda_id === f.id; }).length;
        return [escapeHtml(f.nome), nt + '', np + ''];
      });
      moldura(tabela(['Fazenda', 'Tratores', 'Pendências abertas'], linhas, 'Nenhuma fazenda.'));
      return;
    }
    if (tipo === 'tratores') {
      var ls = state.tratores.slice().sort(function (a, b) { return nomeFaz(a.fazenda_id).localeCompare(nomeFaz(b.fazenda_id)); })
        .map(function (t) {
          return [escapeHtml(t.numero), escapeHtml(t.modelo || '—'), escapeHtml((t.implemento_tipo || '—').replace(/_/g, ' ')),
            escapeHtml(nomeFaz(t.fazenda_id)), t.roda_2_turnos ? 'Sim' : 'Não'];
        });
      moldura(tabela(['Trator', 'Modelo', 'Implemento', 'Fazenda', '2 turnos'], ls, 'Nenhum trator.'));
      return;
    }
    if (tipo === 'operadores') {
      if (state.operadores === null) {
        moldura('<div class="loading" style="padding:18px">Carregando...</div>');
        sb.from('operadores').select('id,nome,fazenda_id,ativo').order('nome').then(function (r) {
          state.operadores = r.data || []; if ((location.hash || '').indexOf('operadores') >= 0) viewConfigLista('operadores');
        });
        return;
      }
      var lo = state.operadores.map(function (o) {
        return [escapeHtml(o.nome), escapeHtml(nomeFaz(o.fazenda_id)), o.ativo ? 'Ativo' : 'Inativo'];
      });
      moldura(tabela(['Operador', 'Fazenda', 'Situação'], lo, 'Nenhum operador.'));
      return;
    }
    if (tipo === 'usuarios') {
      if (state.usuarios === null) {
        moldura('<div class="loading" style="padding:18px">Carregando...</div>');
        sb.from('profiles').select('id,nome,email,perfil,fazenda_id').then(function (r) {
          state.usuarios = r.data || []; if ((location.hash || '').indexOf('usuarios') >= 0) viewConfigLista('usuarios');
        });
        return;
      }
      var lu = state.usuarios.map(function (u) {
        return [escapeHtml(u.nome), escapeHtml(u.email || '—'), escapeHtml(perfilLabel(u.perfil)),
          escapeHtml(u.fazenda_id ? nomeFaz(u.fazenda_id) : 'Todas')];
      });
      moldura(tabela(['Nome', 'Email', 'Perfil', 'Fazenda'], lu, 'Nenhum usuário.'));
      return;
    }
    location.hash = '#/config';
  }

  function tabela(cols, linhas, vazio) {
    if (!linhas.length) return '<div class="empty"><div class="big">' + escapeHtml(vazio) + '</div></div>';
    var h = '<div class="ctable-wrap"><table class="ctable"><thead><tr>';
    cols.forEach(function (c) { h += '<th>' + escapeHtml(c) + '</th>'; });
    h += '</tr></thead><tbody>';
    linhas.forEach(function (ln) {
      h += '<tr>';
      ln.forEach(function (cell) { h += '<td>' + cell + '</td>'; });
      h += '</tr>';
    });
    return h + '</tbody></table></div>';
  }

  /* ---------- Etapa 3: Enviar ficha ---------- */
  function fazendasParaEnvio() {
    if (state.profile && state.profile.fazenda_id) {
      var f = find(state.fazendas, state.profile.fazenda_id);
      return f ? [f] : state.fazendas;
    }
    return state.fazendas;
  }

  function viewEnviar() {
    var fazs = fazendasParaEnvio();
    var html = crumb([['#/painel', 'Painel'], [null, 'Enviar ficha']]);
    html += '<div class="section-title">Enviar ficha</div>';
    html += '<div class="send-card">';
    if (fazs.length === 1) {
      html += '<input type="hidden" id="env-faz" value="' + fazs[0].id + '">';
      html += '<div class="send-faz">Fazenda: <b>' + escapeHtml(fazs[0].nome) + '</b></div>';
    } else {
      html += '<div class="field"><label for="env-faz">Fazenda</label>' +
        '<select id="env-faz" class="inp"><option value="">Escolha a fazenda…</option>' +
        fazs.map(function (f) { return '<option value="' + f.id + '">' + escapeHtml(f.nome) + '</option>'; }).join('') +
        '</select></div>';
    }
    html += '<label class="send-btn" for="env-cam">📷 Tirar foto</label>';
    html += '<input id="env-cam" type="file" accept="image/*" capture="environment" class="hide">';
    html += '<label class="send-btn send-btn-2" for="env-gal">🖼️ Escolher da galeria</label>';
    html += '<input id="env-gal" type="file" accept="image/*" multiple class="hide">';
    html += '<div class="send-hint">Tire na hora ou escolha da galeria (pode mandar várias de uma vez). A foto é reduzida automaticamente para economizar espaço. O login e a fazenda já vão junto.</div>';
    html += '<div id="env-status" class="send-status"></div>';
    html += '</div>';
    html += '<div class="send-foot"><a class="btn btn-ghost" href="#/conferir">Ver fila de conferência ›</a></div>';
    el.view.innerHTML = html;
    bindCards();
    document.getElementById('env-cam').addEventListener('change', onEnviarFiles);
    document.getElementById('env-gal').addEventListener('change', onEnviarFiles);
  }

  function onEnviarFiles(e) {
    var fazEl = document.getElementById('env-faz');
    var fazId = fazEl ? fazEl.value : '';
    if (!fazId) { alerta('Escolha a fazenda antes de enviar a foto.'); e.target.value = ''; return; }
    var files = Array.prototype.slice.call(e.target.files || []);
    if (!files.length) return;
    var status = document.getElementById('env-status');
    var ok = 0, i = 0;
    function next() {
      if (i >= files.length) {
        status.className = 'send-status ok';
        status.innerHTML = ok + (ok === 1 ? ' ficha enviada' : ' fichas enviadas') + '! Já ' +
          (ok === 1 ? 'está' : 'estão') + ' na <a href="#/conferir">fila de conferência</a>.';
        e.target.value = '';
        return;
      }
      status.className = 'send-status';
      status.textContent = 'Enviando ' + (i + 1) + ' de ' + files.length + '…';
      resizeImage(files[i], 1600, 0.7).then(function (blob) {
        var path = state.profile.cliente_id + '/' + fazId + '/' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.jpg';
        return sb.storage.from('fichas').upload(path, blob, { contentType: 'image/jpeg', upsert: false }).then(function (up) {
          if (up.error) throw up.error;
          return sb.from('envios').insert({
            cliente_id: state.profile.cliente_id, fazenda_id: fazId, foto_path: path,
            enviado_por: state.profile.id, status: 'pendente'
          });
        });
      }).then(function (ins) {
        if (ins && ins.error) throw ins.error;
        ok++; i++; next();
      }).catch(function (err) {
        status.className = 'send-status err';
        status.textContent = 'Erro ao enviar a foto ' + (i + 1) + ': ' + (err.message || err) + '. Confira o preparo do Storage e tente de novo.';
      });
    }
    next();
  }

  function resizeImage(file, maxDim, quality) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        var cw = Math.max(1, Math.round(img.width * scale));
        var ch = Math.max(1, Math.round(img.height * scale));
        var canvas = document.createElement('canvas');
        canvas.width = cw; canvas.height = ch;
        canvas.getContext('2d').drawImage(img, 0, 0, cw, ch);
        canvas.toBlob(function (blob) { blob ? resolve(blob) : reject(new Error('não consegui processar a imagem')); }, 'image/jpeg', quality || 0.7);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('não consegui abrir a imagem')); };
      img.src = url;
    });
  }

  /* ---------- Etapa 3: Fila de conferência ---------- */
  function viewConferir() {
    var html = crumb([['#/painel', 'Painel'], [null, 'Conferir fichas']]);
    html += '<div class="section-title">Fichas aguardando conferência</div>';
    html += '<div id="conf-list"><div class="loading" style="padding:18px">Carregando…</div></div>';
    el.view.innerHTML = html;
    sb.from('envios').select('id,fazenda_id,foto_path,enviado_em,status').eq('status', 'pendente').order('enviado_em', { ascending: true })
      .then(function (r) {
        var box = document.getElementById('conf-list'); if (!box) return;
        if (r.error) { box.innerHTML = '<div class="empty"><div class="big">Não consegui carregar a fila.</div><div>' + escapeHtml(r.error.message) + '</div></div>'; return; }
        var rows = r.data || [];
        if (!rows.length) { box.innerHTML = '<div class="empty"><div class="big">Nada para conferir 👍</div><div>Quando chegarem fotos novas, elas aparecem aqui.</div></div>'; return; }
        box.innerHTML = '<div class="conf-grid">' + rows.map(function (ev) {
          return '<div class="conf-item" data-go="#/conferir/' + ev.id + '">' +
            '<div class="conf-thumb" id="th-' + ev.id + '"><div class="ph">📷</div></div>' +
            '<div class="conf-info"><div class="conf-faz">' + escapeHtml(nomeFaz(ev.fazenda_id)) + '</div>' +
            '<div class="conf-when">Enviada em ' + formatBrDataHora(ev.enviado_em) + '</div>' +
            '<div class="conf-cta">Conferir ›</div></div></div>';
        }).join('') + '</div>';
        bindCards();
        rows.forEach(function (ev) {
          sb.storage.from('fichas').createSignedUrl(ev.foto_path, 3600).then(function (s) {
            if (s && s.data && s.data.signedUrl) {
              var t = document.getElementById('th-' + ev.id);
              if (t) { t.style.backgroundImage = 'url(' + s.data.signedUrl + ')'; t.classList.add('has'); t.innerHTML = ''; }
            }
          });
        });
      });
  }

  function viewConferencia(id) {
    var html = crumb([['#/painel', 'Painel'], ['#/conferir', 'Conferir'], [null, 'Conferência']]);
    html += '<div class="section-title">Conferir ficha</div>';
    html += '<div id="conf-detail"><div class="loading" style="padding:18px">Carregando…</div></div>';
    el.view.innerHTML = html;
    sb.from('envios').select('id,fazenda_id,foto_path,enviado_em,status').eq('id', id).single().then(function (r) {
      var box = document.getElementById('conf-detail'); if (!box) return;
      if (r.error || !r.data) { box.innerHTML = '<div class="empty"><div class="big">Ficha não encontrada.</div></div>'; return; }
      var ev = r.data;
      sb.storage.from('fichas').createSignedUrl(ev.foto_path, 3600).then(function (s) {
        var url = (s && s.data) ? s.data.signedUrl : '';
        box.innerHTML =
          '<div class="conf-faz2">' + escapeHtml(nomeFaz(ev.fazenda_id)) + ' · enviada em ' + formatBrDataHora(ev.enviado_em) + '</div>' +
          '<div class="conf-photo" id="conf-photo"><div class="ph">📷 carregando…</div></div>' +
          '<div class="conf-soon">A tela de <b>preencher à mão e lançar as pendências</b> é o próximo passo. Por enquanto, toque na foto para abrir e dar <b>zoom</b> (a letra fica grande).</div>';
        var ph = document.getElementById('conf-photo');
        if (url) { ph.style.backgroundImage = 'url(' + url + ')'; ph.classList.add('has'); ph.innerHTML = ''; ph.addEventListener('click', function () { abrirZoom(url); }); }
        else { ph.innerHTML = '<div class="ph">Não consegui abrir a foto.</div>'; }
      });
    });
  }

  function abrirZoom(url) {
    document.getElementById('zoom-img').src = url;
    document.getElementById('foto-zoom').classList.remove('hide');
  }
  function fecharZoom() {
    document.getElementById('foto-zoom').classList.add('hide');
    document.getElementById('zoom-img').src = '';
  }
  function nomeFaz(fid) { var f = find(state.fazendas, fid); return f ? f.nome : '—'; }
  function formatBrDataHora(s) {
    if (!s) return '';
    var d = new Date(s);
    return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /* ---------- Util ---------- */
  function crumb(items) {
    var h = '<div class="crumb">';
    items.forEach(function (it, i) {
      if (i) h += '<span class="sep">›</span>';
      if (it[0]) h += '<a href="' + it[0] + '">' + escapeHtml(it[1]) + '</a>';
      else h += '<span>' + escapeHtml(it[1]) + '</span>';
    });
    return h + '</div>';
  }
  function bindCards() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-go]'), function (c) {
      c.addEventListener('click', function () { location.hash = c.getAttribute('data-go'); });
    });
  }
  function find(arr, id) { for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i]; return null; }
  function formatBr(s) { if (!s) return ''; var p = s.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Enviar / Conferir
  document.getElementById('btn-enviar').addEventListener('click', function () { location.hash = '#/enviar'; });
  document.getElementById('btn-conferir').addEventListener('click', function () { location.hash = '#/conferir'; });
  // Visor de foto (zoom)
  document.getElementById('zoom-close').addEventListener('click', fecharZoom);
  document.getElementById('foto-zoom').addEventListener('click', function (e) { if (e.target.id === 'foto-zoom') fecharZoom(); });

  // Configurações
  document.getElementById('btn-config').addEventListener('click', function () {
    location.hash = '#/config';
  });

  // Logout
  document.getElementById('btn-sair').addEventListener('click', function () {
    sb.auth.signOut().then(function () { location.reload(); });
  });

  /* ---------- Start ---------- */
  var recovering = false;
  sb.auth.onAuthStateChange(function (event) {
    if (event === 'PASSWORD_RECOVERY') {
      recovering = true;
      el.app.classList.add('hide');
      el.login.classList.remove('hide');
      setMode('recovery');
      el.nova.focus();
    }
  });

  sb.auth.getSession().then(function (r) {
    if (recovering) return;
    if (r.data.session) iniciarApp();
    else { el.login.classList.remove('hide'); setMode('login'); el.email.focus(); }
  });
})();
