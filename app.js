/* Capitão da Frota — app (SPA) */
(function () {
  'use strict';

  var cfg = window.CAPITAO_CONFIG;
  var sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY);

  // Link de convite: o Supabase abre o site já logado, com "type=invite" no endereço.
  // Capturamos ANTES de o supabase-js consumir/limpar o hash, para pedir a criação da senha.
  var inviteNaUrl = /[#&]type=invite(?:&|$)/.test(location.hash || '');

  // Estado em memória
  var state = {
    profile: null,       // {id, nome, perfil, cliente_id}
    clienteNome: '',
    fazendas: [],        // [{id,nome}]
    tratores: [],        // [{id,fazenda_id,numero,modelo,implemento_tipo,roda_2_turnos}]
    pendencias: [],      // abertas, já com item+trator+fazenda
    itens: [],           // a régua do cliente (109 itens) [{id,codigo,descricao,categoria,gravidade,prazo_dias,numero_ficha}]
    implementos: [],     // [{id,fazenda_id,numero,tipo,descricao,ativo}]
    envios: [],          // fichas aguardando conferência [{id,fazenda_id}]
    intervalos: {},      // intervalos de troca de óleo por tipo {motor:400, hidraulico:1200}
    trocas: [],          // trocas de óleo registradas [{trator_id,tipo,data,horimetro}]
    horimetros: {},      // horímetro atual por trator {trator_id:{valor,data}}
    parados: {},         // trator parado {trator_id:{parado,desde,motivo}}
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
  var inviting = false;    // true quando a pessoa chegou por link de convite (cria a 1ª senha)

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
    if (m === 'recovery') {
      var lblNova = document.querySelector('#f-nova label');
      if (inviting) {
        el.loginBtn.textContent = 'Criar senha e entrar';
        el.loginSub.textContent = 'Bem-vindo! Crie sua senha de acesso.';
        if (lblNova) lblNova.textContent = 'Senha';
      } else {
        el.loginBtn.textContent = 'Salvar nova senha';
        el.loginSub.textContent = 'Crie sua nova senha de acesso.';
        if (lblNova) lblNova.textContent = 'Nova senha';
      }
    }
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
      el.loginMsg.textContent = 'A senha precisa ter pelo menos 6 letras/números.'; el.loginMsg.className = 'msg err'; return;
    }
    el.loginBtn.disabled = true; el.loginBtn.textContent = 'Salvando...';
    sb.auth.updateUser({ password: el.nova.value }).then(function (r) {
      if (r.error) {
        el.loginMsg.textContent = 'Não consegui salvar: ' + r.error.message;
        el.loginMsg.className = 'msg err'; el.loginBtn.disabled = false;
        el.loginBtn.textContent = inviting ? 'Criar senha e entrar' : 'Salvar nova senha'; return;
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
      var bd = document.getElementById('btn-diretoria');
      if (bd) bd.classList.toggle('hide', !podeVerDiretoria());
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
          .select('id,fazenda_id,trator_id,item_id,implemento_id,vezes,tipo,gravidade_base,prazo,aberta_em,observacao,status,' +
            'itens(descricao,codigo,categoria,numero_ficha),tratores(numero,implemento_tipo)')
          .eq('status', 'aberta'),
        sb.from('itens')
          .select('id,codigo,descricao,categoria,gravidade,prazo_dias,numero_ficha')
          .order('categoria').order('numero_ficha'),
        sb.from('implementos').select('id,fazenda_id,numero,tipo,descricao,ativo').eq('ativo', true).order('numero'),
        sb.from('envios').select('id,fazenda_id').eq('status', 'pendente')
      ]);
    }).then(function (res) {
      state.clienteNome = res[0].data ? res[0].data.nome : '';
      el.topClient.textContent = state.clienteNome;
      state.fazendas = res[1].data || [];
      state.tratores = res[2].data || [];
      state.pendencias = res[3].data || [];
      state.itens = res[4].data || [];
      state.implementos = (res[5] && res[5].data) || [];
      state.envios = (res[6] && res[6].data) || [];
    }).then(function () {
      return carregarManutencao();
    });
  }

  // Dados de manutenção (óleo): intervalos, trocas registradas e horímetro atual
  // por trator. Resiliente — se as tabelas ainda não existirem (012 não rodada),
  // segue sem quebrar o painel.
  function carregarManutencao() {
    function ok(p, fb) {
      return p.then(function (r) {
        if (r && r.error) { console.error('Manutenção: erro na consulta', r.error); return fb; }
        return (r && r.data) ? r.data : fb;
      }).catch(function (e) { console.error('Manutenção: falha na consulta', e); return fb; });
    }
    return Promise.all([
      ok(sb.from('manutencao_intervalos').select('tipo,horas'), []),
      ok(sb.from('trocas_oleo').select('id,trator_id,tipo,data,horimetro').order('data', { ascending: false }), []),
      ok(sb.from('fichas').select('trator_id,horimetro,horimetro_2,semana_inicio'), []),
      ok(sb.from('tratores').select('id,parado,parado_desde,parado_motivo'), [])
    ]).then(function (res) {
      state.intervalos = {};
      res[0].forEach(function (r) { state.intervalos[r.tipo] = r.horas; });
      state.trocas = res[1];
      state.parados = {};
      res[3].forEach(function (t) { if (t.parado) state.parados[t.id] = { parado: true, desde: t.parado_desde, motivo: t.parado_motivo }; });
      // horímetro atual de cada trator = maior leitura registrada (o horímetro só sobe)
      var H = {};
      res[2].forEach(function (f) {
        var v = (f.horimetro_2 != null) ? Number(f.horimetro_2) : (f.horimetro != null ? Number(f.horimetro) : null);
        if (v == null || isNaN(v)) return;
        var atual = H[f.trator_id];
        if (!atual || v > atual.valor) H[f.trator_id] = { valor: v, data: f.semana_inicio || '' };
      });
      state.horimetros = H;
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
  function podeEditarIntervalos() {
    return state.profile && ['dono', 'gerente_geral', 'administrador', 'provedor'].indexOf(state.profile.perfil) >= 0;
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
    var g = 0, m = 0, l = 0, atras = 0, graveAtras = 0, duv = 0, pior = null;
    ps.forEach(function (p) {
      if (p.gravidade_base === 'grave') g++;
      else if (p.gravidade_base === 'medio') m++;
      else l++;
      if (p.tipo === 'duvida') duv++;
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
    return { total: ps.length, g: g, m: m, l: l, atras: atras, graveAtras: graveAtras, duvidas: duv, pior: pior, estado: estado, label: label };
  }

  // quantas fichas estão aguardando conferência (de uma fazenda, ou de todas)
  function fichasConferir(fid) {
    return state.envios.filter(function (e) { return fid ? e.fazenda_id === fid : true; }).length;
  }

  /* ---------- Óleo / horímetro ---------- */
  var OLEO_TIPOS = [{ k: 'motor', nome: 'Óleo do motor' }, { k: 'hidraulico', nome: 'Óleo hidráulico' }];

  function intervaloDe(tipo) {
    var h = state.intervalos[tipo];
    return (h != null) ? h : (tipo === 'motor' ? 400 : 1200);
  }
  function ultimaTroca(tid, tipo) {
    var achada = null;
    state.trocas.forEach(function (t) {
      if (t.trator_id !== tid || t.tipo !== tipo) return;
      if (!achada || (t.data || '') > (achada.data || '')) achada = t;
    });
    return achada;
  }
  function podeRegistrarTroca(fazendaId) {
    if (!state.profile) return false;
    var p = state.profile.perfil;
    if (['dono', 'gerente_geral', 'administrador', 'provedor'].indexOf(p) >= 0) return true;
    return p === 'gerente_fazenda' && state.profile.fazenda_id === fazendaId;
  }
  // corrigir/excluir troca: dono, chefe de frotas, administrador
  function podeEditarTroca() {
    return state.profile && ['dono', 'gerente_geral', 'administrador', 'provedor'].indexOf(state.profile.perfil) >= 0;
  }
  function nomeTipoOleo(tipo) { return tipo === 'motor' ? 'Óleo do motor' : 'Óleo hidráulico'; }

  /* ---------- Visão da diretoria: permissões, trator parado, semanas ---------- */
  function podeVerDiretoria() {
    return state.profile && ['dono', 'gerente_geral', 'provedor'].indexOf(state.profile.perfil) >= 0;
  }
  function tratorParado(tid) { return !!(state.parados[tid] && state.parados[tid].parado); }
  // marcar parado: dono, chefe de frotas, administrador e gerente da fazenda (só a dele)
  function podeParar(fazendaId) {
    if (!state.profile) return false;
    var p = state.profile.perfil;
    if (['dono', 'gerente_geral', 'administrador', 'provedor'].indexOf(p) >= 0) return true;
    return p === 'gerente_fazenda' && state.profile.fazenda_id === fazendaId;
  }
  // semanas começam no DOMINGO (preferência do Vitor)
  function inicioSemana(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - x.getDay()); return x; }
  function isoDe(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function addDiasDate(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  // só a parte da data (YYYY-MM-DD), mesmo que venha com hora/fuso junto do banco
  function soData(iso) { return iso ? String(iso).slice(0, 10) : ''; }
  function semanaDomingoDe(iso) { var d = soData(iso); if (!d) return ''; return isoDe(inicioSemana(new Date(d + 'T00:00:00'))); }
  // a ficha pertence à semana domingo–sábado que CONTÉM o semana_inicio dela
  // (comparação direta de texto YYYY-MM-DD, sem depender de fuso)
  function naSemana(iso, semana) { var d = soData(iso); return !!d && d >= semana.iniISO && d < semana.fimExclISO; }
  function semanasRecentes(n) {
    var dom = inicioSemana(new Date()), out = [];
    for (var i = n - 1; i >= 0; i--) {
      var ini = addDiasDate(dom, -7 * i), fimExcl = addDiasDate(ini, 7);
      // rótulo = DOMINGO (1º dia da semana, regra do Vitor); a semana vai de domingo a sábado
      out.push({ iniISO: isoDe(ini), fimExclISO: isoDe(fimExcl), tercaISO: isoDe(addDiasDate(fimExcl, 2)), label: pad2(ini.getDate()) + '/' + pad2(ini.getMonth() + 1) });
    }
    return out;
  }
  // pendências abertas no fim de uma semana (fimExclISO = domingo seguinte), por fazenda e no total
  function snapshotSemana(fimExclISO, pends, entradaFn) {
    var porFaz = {}, tot = { g: 0, m: 0, l: 0 };
    pends.forEach(function (p) {
      var entrada = entradaFn ? entradaFn(p) : p.aberta_em;
      var aberta = entrada && entrada < fimExclISO;
      var fechada = p.resolvida_em && p.resolvida_em < fimExclISO;
      if (!aberta || fechada) return;
      var f = porFaz[p.fazenda_id] || (porFaz[p.fazenda_id] = { g: 0, m: 0, l: 0, atras: 0, total: 0 });
      f.total++;
      if (p.gravidade_base === 'grave') { f.g++; tot.g++; }
      else if (p.gravidade_base === 'medio') { f.m++; tot.m++; }
      else { f.l++; tot.l++; }
      if (p.prazo && p.prazo < fimExclISO) f.atras++;
    });
    return { porFaz: porFaz, tot: tot };
  }
  function fazendasEmAlerta(snap) {
    var n = 0;
    Object.keys(snap.porFaz).forEach(function (fid) { var f = snap.porFaz[fid]; if (f.g > 0 || f.atras > 0) n++; });
    return n;
  }
  // % de fichas no prazo numa semana: esperado = 1 por trator ativo (2 se roda 2 turnos);
  // no prazo = ficha daquela semana enviada até a terça da semana seguinte
  function percentNoPrazo(semana, fichas) {
    var esperado = 0;
    state.tratores.forEach(function (t) { if (!tratorParado(t.id)) esperado += t.roda_2_turnos ? 2 : 1; });
    if (esperado === 0) return null;
    var recebido = {};
    fichas.forEach(function (f) {
      if (!naSemana(f.semana_inicio, semana) || !ehDiaria(f)) return; // só a diária conta
      var ed = soData(f.enviada_em);
      if (ed && ed <= semana.tercaISO) recebido[f.trator_id + '|' + (f.turno || '')] = true;
    });
    var n = Object.keys(recebido).length;
    return Math.round(100 * Math.min(n, esperado) / esperado);
  }
  // detalhe de uma semana: esperadas, recebidas (qualquer data) e quantas chegaram FORA do prazo
  // (depois da terça seguinte). % no prazo = recebidas no prazo / esperadas.
  function detalhePrazo(semana, fichas) {
    var esperado = 0;
    state.tratores.forEach(function (t) { if (!tratorParado(t.id)) esperado += t.roda_2_turnos ? 2 : 1; });
    // recebida = trator+turno com ficha DIÁRIA na semana (uma vez só); a quinzenal convive com a
    // diária e NÃO entra na conta. no prazo = enviada até a terça seguinte.
    var slots = {}; // trator|turno -> chegou no prazo?
    fichas.forEach(function (f) {
      if (!naSemana(f.semana_inicio, semana) || !ehDiaria(f)) return;
      var k = f.trator_id + '|' + (f.turno || '');
      var ed = soData(f.enviada_em), noPrazo = !!(ed && ed <= semana.tercaISO);
      if (!(k in slots) || noPrazo) slots[k] = noPrazo; // se algum do slot veio no prazo, conta no prazo
    });
    var recebido = 0, fora = 0;
    Object.keys(slots).forEach(function (k) { recebido++; if (!slots[k]) fora++; });
    var noPrazo = recebido - fora;
    return { esperado: esperado, recebido: recebido, fora: fora, noPrazo: noPrazo, pct: esperado ? Math.round(100 * Math.min(noPrazo, esperado) / esperado) : null };
  }
  // DD/MM a partir de um YYYY-MM-DD (ignora hora/fuso)
  function ddmm(iso) { var s = soData(iso); return s ? s.slice(8, 10) + '/' + s.slice(5, 7) : ''; }
  // ficha diária (a quinzenal convive com a diária e não entra na conta de recebidas/esperadas)
  function ehDiaria(f) { return (f.tipo_ficha || 'diaria') !== 'quinzenal'; }
  // fichas de uma semana (domingo–sábado): por fazenda, quantas esperadas (1 por trator ativo, 2 se roda 2 turnos),
  // quantas chegaram e a lista do que faltou (número + turno quando é trator de 2 turnos). Trator parado não conta.
  function faltamFichas(semana, fichas) {
    var recebidas = {}; // trator_id -> { manha:true, noite:true, unico:true }
    fichas.forEach(function (f) {
      if (!naSemana(f.semana_inicio, semana) || !ehDiaria(f)) return; // só a diária conta
      var set = recebidas[f.trator_id] || (recebidas[f.trator_id] = {});
      set[f.turno || 'unico'] = true;
    });
    var porFaz = {};
    state.tratores.forEach(function (t) {
      if (tratorParado(t.id)) return;
      var fz = porFaz[t.fazenda_id] || (porFaz[t.fazenda_id] = { esp: 0, chegou: 0, faltam: [] });
      var set = recebidas[t.id] || {};
      if (t.roda_2_turnos) {
        var extras = set.unico ? 1 : 0; // ficha sem turno definido cobre um dos dois
        ['manha', 'noite'].forEach(function (tur) {
          fz.esp++;
          var tem = set[tur];
          if (!tem && extras > 0) { tem = true; extras--; }
          if (tem) fz.chegou++;
          else fz.faltam.push({ numero: t.numero, turno: tur });
        });
      } else {
        fz.esp++;
        if (set.manha || set.noite || set.unico) fz.chegou++;
        else fz.faltam.push({ numero: t.numero, turno: '' });
      }
    });
    return porFaz;
  }
  // situação do óleo de um tipo: sem_leitura / sem_registro / vencida / proxima / emdia
  function statusOleo(tid, tipo) {
    var intervalo = intervaloDe(tipo);
    var atual = state.horimetros[tid];
    var troca = ultimaTroca(tid, tipo);
    if (!atual) return { estado: 'sem_leitura', intervalo: intervalo };
    if (!troca) return { estado: 'sem_registro', intervalo: intervalo, atual: atual.valor };
    var rodadas = atual.valor - Number(troca.horimetro);
    var restante = intervalo - rodadas;
    var estado = restante <= 0 ? 'vencida' : (restante <= intervalo * 0.1 ? 'proxima' : 'emdia');
    return { estado: estado, intervalo: intervalo, atual: atual.valor, rodadas: rodadas, restante: restante, troca: troca };
  }
  // pior alerta de óleo do trator: 2 vencida, 1 próxima, 0 ok/sem dados
  function oleoAlerta(tid) {
    var pior = 0;
    OLEO_TIPOS.forEach(function (o) {
      var e = statusOleo(tid, o.k).estado;
      if (e === 'vencida') pior = Math.max(pior, 2);
      else if (e === 'proxima') pior = Math.max(pior, 1);
    });
    return pior;
  }

  function pesoEstado(e) { return { critico: 0, atencao: 1, emdia: 2, ok: 3 }[e]; }

  /* ---------- Roteador ---------- */
  window.addEventListener('hashchange', roteador);

  function roteador() {
    var h = location.hash || '#/painel';
    var parts = h.replace('#/', '').split('/');
    if (parts[0] === 'fazenda' && parts[1]) {
      if (parts[2] === 'conferir') return viewConferir(parts[1]);
      return viewFazenda(parts[1]);
    }
    if (parts[0] === 'trator' && parts[1]) return viewTrator(parts[1]);
    if (parts[0] === 'pendencia' && parts[1]) return viewPendencia(parts[1]);
    if (parts[0] === 'enviar') return viewEnviar();
    if (parts[0] === 'conferir') { if (parts[1]) return viewConferencia(parts[1]); return viewConferir(); }
    if (parts[0] === 'lista') {
      if (parts[1] === 'oleo') return viewListaOleo();
      return viewLista(parts[1] || 'abertas', parts[2] || '');
    }
    if (parts[0] === 'diretoria') return viewDiretoria();
    if (parts[0] === 'config') {
      if (parts[1] === 'item' && parts[2]) return viewItemGravidade(parts[2]);
      if (parts[1] === 'gravidade') return viewItensGravidade();
      if (parts[1] === 'oleo') return viewConfigOleo();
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
    var totalDuvidas = state.pendencias.filter(function (p) { return p.tipo === 'duvida'; }).length;

    var totalConferir = fichasConferir(null);
    var totalOleo = state.tratores.filter(function (t) { return oleoAlerta(t.id) > 0; }).length;

    var resumos = state.fazendas.map(function (f) {
      var r = resumoFazenda(f.id); r.id = f.id; r.nome = f.nome; r.conferir = fichasConferir(f.id); return r;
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
      kpi('Pendências abertas', totalAbertas, '', 'ver todas', '#/lista/abertas') +
      kpi('Graves', totalGraves, 'grave', 'prazo de 2 dias', '#/lista/graves') +
      kpi('Atrasadas', totalAtras, 'atraso', 'passaram do prazo', '#/lista/atrasadas') +
      kpi('Dúvidas a confirmar', totalDuvidas, 'duvida', 'conferir na ficha', '#/lista/duvidas') +
      kpi('Fichas a conferir', totalConferir, 'conferir', 'fotos aguardando', '#/conferir') +
      kpi('Óleo a trocar', totalOleo, 'oleo', 'tratores no aviso', '#/lista/oleo') +
      kpi('Fazendas críticas', fazCriticas, '', 'de ' + state.fazendas.length + ' fazendas', 'scroll') +
      '</div>';

    html += '<div class="section-title" id="faz-urgencia">Fazendas por urgência</div>';
    if (!resumos.length) {
      html += '<div class="empty"><div class="big">Nenhuma fazenda cadastrada ainda.</div></div>';
    } else {
      html += '<div class="cards">';
      resumos.forEach(function (r) { html += cardFazenda(r); });
      html += '</div>';
    }
    el.view.innerHTML = html;
    bindCards();
    var kf = document.getElementById('kpi-fazendas');
    if (kf) kf.addEventListener('click', function () {
      var s = document.getElementById('faz-urgencia');
      if (s && s.scrollIntoView) s.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function kpi(label, value, cls, foot, go) {
    var clicavel = !!go;
    var dataGo = (go && go.charAt(0) === '#') ? ' data-go="' + go + '"' : '';
    var idAttr = (go === 'scroll') ? ' id="kpi-fazendas"' : '';
    var chev = clicavel ? '<span class="kpi-chev">›</span>' : '';
    return '<div class="kpi ' + cls + (clicavel ? ' kpi-go' : '') + '"' + dataGo + idAttr + '>' + chev +
      '<div class="label">' + label + '</div>' +
      '<div class="value">' + value + '</div>' +
      '<div class="foot">' + (foot || '&nbsp;') + '</div></div>';
  }

  function cardFazenda(r) {
    return '<div class="card s-' + r.estado + '" data-go="#/fazenda/' + r.id + '">' +
      '<div class="edge"></div>' +
      '<div class="card-head">' +
        '<div><div class="card-name">' + escapeHtml(r.nome) + '</div>' +
          '<div class="card-meta">' + r.total + (r.total === 1 ? ' pendência aberta' : ' pendências abertas') +
            (r.duvidas ? ' · <span class="meta-duv">' + r.duvidas + (r.duvidas === 1 ? ' dúvida' : ' dúvidas') + '</span>' : '') + '</div></div>' +
        pill(r.estado, r.label) +
      '</div>' +
      '<div class="sev-row">' +
        sevBox('g', r.g, 'graves') + sevBox('m', r.m, 'médios') + sevBox('l', r.l, 'leves') +
      '</div>' +
      (r.conferir ? '<div class="card-conf" data-go="#/fazenda/' + r.id + '/conferir">📷 ' +
        r.conferir + (r.conferir === 1 ? ' ficha para conferir' : ' fichas para conferir') + ' ›</div>' : '') +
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

  /* ---------- Tela: Visão da diretoria ---------- */
  function viewDiretoria() {
    if (!podeVerDiretoria()) { location.hash = '#/painel'; return; }
    var html = crumb([['#/painel', 'Painel'], [null, 'Diretoria']]);
    html += '<div class="section-title">Visão da diretoria</div>';
    html += '<div id="dir-body"><div class="loading" style="padding:18px">Carregando a evolução da frota…</div></div>';
    el.view.innerHTML = html;
    var semanas = semanasRecentes(8);
    var desde4 = semanas[Math.max(0, semanas.length - 4)].iniISO;
    // devolve os dados ou a reserva; registra o erro no console (não engole em silêncio)
    function g(p, fb) {
      return p.then(function (r) {
        if (r && r.error) { console.error('Diretoria: erro na consulta', r.error); return fb; }
        return (r && r.data) ? r.data : fb;
      }).catch(function (e) { console.error('Diretoria: falha na consulta', e); return fb; });
    }
    Promise.all([
      g(sb.from('pendencias').select('fazenda_id,trator_id,item_id,gravidade_base,aberta_em,resolvida_em,prazo,status'), []),
      g(sb.from('fichas').select('trator_id,turno,tipo_ficha,operador_id,semana_inicio,enviada_em'), []),
      g(sb.from('marcacoes').select('fichas!inner(trator_id,turno,semana_inicio,operadores(nome))').gte('fichas.semana_inicio', desde4), []),
      g(sb.from('marcacoes').select('item_id,fichas!inner(trator_id,semana_inicio)'), [])
    ]).then(function (res) {
      renderDiretoria(res[0], res[1], res[2], semanas, res[3]);
    });
  }

  function renderDiretoria(pends, fichas, marcs, semanas, origemMarcs) {
    var box = document.getElementById('dir-body'); if (!box) return;
    var hojeISO = new Date().toISOString().slice(0, 10);
    var atual = semanas[semanas.length - 1];

    // semana (domingo) da PRIMEIRA ficha ligada a cada trator+item — usada p/ evolução e tendência
    var origem = {};
    (origemMarcs || []).forEach(function (m) {
      var fi = m.fichas; if (!fi || !fi.semana_inicio || !m.item_id) return;
      var k = fi.trator_id + '|' + m.item_id;
      if (!origem[k] || fi.semana_inicio < origem[k]) origem[k] = fi.semana_inicio;
    });
    function entradaDe(p) {
      return semanaDomingoDe(origem[p.trator_id + '|' + p.item_id] || p.aberta_em);
    }

    var snapAgora = snapshotSemana(isoDe(addDiasDate(new Date(), 1)), pends, entradaDe);
    var snapFimPassada = snapshotSemana(atual.iniISO, pends, entradaDe); // fim da semana passada

    // só compara com a semana passada se ela realmente teve fichas recebidas (nunca inventa semana)
    var semPassada = semanas[semanas.length - 2] || null;
    var temAnterior = !!(semPassada && fichas.some(function (f) {
      return naSemana(f.semana_inicio, semPassada);
    }));
    function cmp(agora, antes, maisEhPior) {
      return temAnterior ? delta(agora, antes, maisEhPior) : '<span class="dl-eq">sem semana anterior para comparar</span>';
    }

    // ---- cartões do topo ----
    var fAlertaAgora = fazendasEmAlerta(snapAgora), fAlertaAntes = fazendasEmAlerta(snapFimPassada);
    var gravesAgora = snapAgora.tot.g, gravesAntes = snapFimPassada.tot.g;
    // % no prazo: última semana JÁ FECHADA (cuja terça seguinte já passou)
    var semCompleta = null;
    for (var i = semanas.length - 1; i >= 0; i--) { if (semanas[i].tercaISO < hojeISO) { semCompleta = semanas[i]; break; } }
    var detFechada = semCompleta ? detalhePrazo(semCompleta, fichas) : null;
    var pctFechada = detFechada ? detFechada.pct : null;
    // pendência mais antiga: conta da SEMANA DA PRIMEIRA FICHA em que o problema apareceu
    // (mesma origem do gráfico de evolução), não do aberta_em da carga. O prazo não muda.
    var antiga = null, antigaOrigemISO = null;
    state.pendencias.forEach(function (p) {
      var oISO = soData(origem[p.trator_id + '|' + p.item_id] || p.aberta_em);
      if (!oISO) return;
      if (!antigaOrigemISO || oISO < antigaOrigemISO) { antigaOrigemISO = oISO; antiga = p; }
    });

    var h = '<div class="kpis">';
    h += dirKpi('Fazendas em alerta', fAlertaAgora, cmp(fAlertaAgora, fAlertaAntes, true), fAlertaAgora > 0 ? 'atencao' : '');
    h += dirKpi('Pendências graves abertas', gravesAgora, cmp(gravesAgora, gravesAntes, true), gravesAgora > 0 ? 'grave' : '');
    var pctInfo;
    if (detFechada) {
      pctInfo = 'semana de ' + semCompleta.label + ': ' + detFechada.recebido + ' de ' + detFechada.esperado + ' recebidas';
      if (detFechada.fora > 0) pctInfo += ' · ' + detFechada.fora + ' fora do prazo';
    } else {
      pctInfo = 'nenhuma semana fechada ainda';
    }
    h += dirKpi('Fichas recebidas no prazo', pctFechada == null ? '—' : pctFechada + '%', '<span class="dl-eq">' + escapeHtml(pctInfo) + '</span>', 'conferir');
    if (antiga && antigaOrigemISO) {
      var semDe = inicioSemana(new Date(antigaOrigemISO + 'T00:00:00'));
      var nSem = Math.round((inicioSemana(new Date(hojeISO + 'T00:00:00')) - semDe) / (7 * 86400000));
      var valAnt = nSem <= 0 ? 'esta semana' : '~' + nSem + (nSem === 1 ? ' semana' : ' semanas');
      var ondeAnt = 'desde ' + ddmm(antigaOrigemISO) + ' · ' + nomeFaz(antiga.fazenda_id) + (antiga.itens && antiga.itens.descricao ? ' · ' + antiga.itens.descricao : '');
      h += dirKpi('Pendência mais antiga', valAnt, '', '', ondeAnt);
    } else {
      h += dirKpi('Pendência mais antiga', '—', '', '', 'nenhuma aberta');
    }
    h += '</div>';

    // ---- gráfico de evolução ----
    h += '<div class="dir-card"><div class="dir-card-tit">Evolução da frota</div>' +
      '<div class="dir-card-sub">Pendências abertas por semana, por gravidade — últimas ' + semanas.length + ' semanas</div>';
    h += chartEvolucao(semanas, pends, entradaDe);
    h += '<div class="chart-leg"><span class="lg g">Graves</span><span class="lg m">Médios</span><span class="lg l">Leves</span></div>';
    h += '</div>';

    // ---- fazendas por urgência (com tendência) ----
    h += '<div class="dir-card"><div class="dir-card-tit">Fazendas por urgência</div>';
    var totPorFazSem = semanas.map(function (s) { return snapshotSemana(s.fimExclISO, pends, entradaDe).porFaz; });
    var linhas = state.fazendas.map(function (f) {
      var r = resumoFazenda(f.id);
      var serie = totPorFazSem.map(function (pf) { return (pf[f.id] && pf[f.id].total) || 0; });
      return { f: f, r: r, serie: serie };
    }).filter(function (x) { return x.r.total > 0 || x.serie.some(function (v) { return v > 0; }); })
      .sort(function (a, b) {
        if (pesoEstado(a.r.estado) !== pesoEstado(b.r.estado)) return pesoEstado(a.r.estado) - pesoEstado(b.r.estado);
        return b.r.total - a.r.total;
      });
    if (!linhas.length) {
      h += '<div class="hist-empty">Ainda sem pendências para mostrar tendência.</div>';
    } else {
      h += '<div class="dir-table">';
      h += '<div class="dt-head"><span>Fazenda</span><span>Estado</span><span>Graves</span><span>Abertas</span><span>Tendência</span><span>Prazo</span></div>';
      linhas.forEach(function (x) {
        h += '<div class="dt-row" data-go="#/fazenda/' + x.f.id + '">' +
          '<span class="dt-faz">' + escapeHtml(x.f.nome) + '</span>' +
          '<span>' + pill(x.r.estado, x.r.label) + '</span>' +
          '<span class="dt-num g" data-l="Graves: ">' + x.r.g + '</span>' +
          '<span class="dt-num" data-l="Abertas: ">' + x.r.total + '</span>' +
          '<span class="dt-trend">' + sparkline(x.serie) + ' ' + tendenciaTexto(x.serie) + '</span>' +
          '<span class="dt-prazo">' + prazoResumo(x.r.pior) + '</span>' +
          '</div>';
      });
      h += '</div>';
    }
    h += '</div>';

    // ---- fichas que não chegaram (semana ANTERIOR; a corrente ainda está sendo preenchida) ----
    // o operador lança a ficha na segunda/terça da semana seguinte, então a semana corrente nunca cobra ficha.
    var alvo = semanas[semanas.length - 2] || atual; // semana passada (domingo–sábado)
    var prazoCorrendo = hojeISO <= alvo.tercaISO;    // prazo = até a terça da semana seguinte
    var ff = faltamFichas(alvo, fichas);
    var fids = Object.keys(ff).filter(function (fid) { return ff[fid].esp > 0; });
    if (prazoCorrendo) {
      // prazo ainda correndo: tom neutro, "X de Y chegaram"
      h += '<div class="dir-card"><div class="dir-card-tit">Fichas da semana de ' + alvo.label + ' · prazo até terça ' + ddmm(alvo.tercaISO) + '</div>';
      if (!fids.length) {
        h += '<div class="hist-empty">Nenhum trator ativo para cobrar ficha. 👍</div>';
      } else {
        h += '<div class="dir-list">';
        fids.sort(function (a, b) { return (ff[b].esp - ff[b].chegou) - (ff[a].esp - ff[a].chegou); }).forEach(function (fid) {
          var r = ff[fid];
          h += '<div class="dl-row dl-neutro" data-go="#/fazenda/' + fid + '"><span>' + escapeHtml(nomeFaz(fid)) + '</span>' +
            '<span class="dl-n">' + r.chegou + ' de ' + r.esp + ' chegaram</span></div>';
        });
        h += '</div>';
      }
      h += '</div>';
    } else {
      // prazo vencido: lista os tratores que faltaram (número + turno se for 2 turnos)
      h += '<div class="dir-card"><div class="dir-card-tit">Fichas que não chegaram · semana de ' + alvo.label + '</div>';
      var faltaFids = fids.filter(function (fid) { return ff[fid].faltam.length; });
      if (!faltaFids.length) {
        h += '<div class="hist-empty">Todas as fichas da semana de ' + alvo.label + ' chegaram (ou os tratores estão parados). 👍</div>';
      } else {
        h += '<div class="dir-list">';
        faltaFids.sort(function (a, b) { return ff[b].faltam.length - ff[a].faltam.length; }).forEach(function (fid) {
          var r = ff[fid];
          var nums = r.faltam.map(function (x) {
            return escapeHtml(x.numero) + (x.turno ? ' (' + (x.turno === 'manha' ? 'manhã' : 'noite') + ')' : '');
          }).join(', ');
          h += '<div class="dl-row dl-falta" data-go="#/fazenda/' + fid + '">' +
            '<div class="dl-faz-l"><span class="dl-faz-n">' + escapeHtml(nomeFaz(fid)) + '</span>' +
            '<span class="dl-n">' + r.faltam.length + (r.faltam.length === 1 ? ' ficha faltando' : ' fichas faltando') + '</span></div>' +
            '<div class="dl-trs">' + nums + '</div></div>';
        });
        h += '</div>';
      }
      h += '</div>';
    }

    // ---- divergência entre turnos ----
    var cont = contarTurnos(marcs);
    var divs = state.tratores.filter(function (t) { return t.roda_2_turnos && cont[t.id] && alertaDiverg(cont[t.id]); });
    h += '<div class="dir-card"><div class="dir-card-tit">Divergência entre turnos</div>' +
      '<div class="dir-card-sub">Mesmo trator, dois turnos anotando quantidades bem diferentes nas últimas 4 semanas. Confira — você decide.</div>';
    if (!divs.length) {
      h += '<div class="hist-empty">Nenhuma divergência grande entre turnos agora.</div>';
    } else {
      divs.forEach(function (t) {
        var c = cont[t.id];
        h += '<div class="diverg" data-go="#/trator/' + t.id + '">' +
          '<div class="dv-tit">⚠ Trator ' + escapeHtml(t.numero) + ' · ' + escapeHtml(nomeFaz(t.fazenda_id)) + '</div>' +
          '<div class="dv-rows">' +
            dvRow(c.manha.nome || 'Turno da manhã', 'manhã', c.manha.n, Math.max(c.manha.n, c.noite.n)) +
            dvRow(c.noite.nome || 'Turno da noite', 'noite', c.noite.n, Math.max(c.manha.n, c.noite.n)) +
          '</div></div>';
      });
    }
    h += '</div>';

    box.innerHTML = h;
    bindCards();
  }

  function dirKpi(label, value, deltaHtml, cls, foot) {
    return '<div class="kpi ' + (cls || '') + '"><div class="label">' + escapeHtml(label) + '</div>' +
      '<div class="value">' + value + '</div>' +
      '<div class="foot">' + (deltaHtml || (foot ? escapeHtml(foot) : '&nbsp;')) + '</div></div>';
  }
  function delta(agora, antes, maisEhPior) {
    if (antes == null) return '&nbsp;';
    var d = agora - antes;
    if (d === 0) return '<span class="dl-eq">igual à semana passada</span>';
    var pior = maisEhPior ? d > 0 : d < 0;
    var seta = d > 0 ? '▲' : '▼';
    var cls = pior ? 'dl-bad' : 'dl-good';
    return '<span class="' + cls + '">' + seta + ' ' + Math.abs(d) + ' vs. semana passada</span>';
  }
  function chartEvolucao(semanas, pends, entradaFn) {
    var dados = semanas.map(function (s) { var t = snapshotSemana(s.fimExclISO, pends, entradaFn).tot; return { g: t.g, m: t.m, l: t.l, tot: t.g + t.m + t.l, label: s.label }; });
    var max = Math.max(1, Math.max.apply(null, dados.map(function (d) { return d.tot; })));
    var W = 100, H = 48, n = dados.length, bw = W / n * 0.6, gap = W / n;
    var svg = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img">';
    dados.forEach(function (d, i) {
      var x = i * gap + (gap - bw) / 2, y = H;
      [['#57B6CC', d.l], ['#FFB020', d.m], ['#FF5A4F', d.g]].forEach(function (seg) {
        var hh = (seg[1] / max) * (H - 1);
        if (hh > 0) { y -= hh; svg += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hh.toFixed(1) + '" fill="' + seg[0] + '"/>'; }
      });
    });
    svg += '</svg>';
    var tops = '<div class="chart-row chart-tops">' + dados.map(function (d) { return '<span>' + (d.tot > 0 ? d.tot : '') + '</span>'; }).join('') + '</div>';
    var labs = '<div class="chart-row chart-labs">' + dados.map(function (d) { return '<span>' + d.label + '</span>'; }).join('') + '</div>';
    return '<div class="chart-wrap">' + tops + svg + labs + '</div>';
  }
  function sparkline(vals) {
    if (!vals.length) return '';
    var max = Math.max(1, Math.max.apply(null, vals)), n = vals.length, W = 46, H = 14;
    var pts = vals.map(function (v, i) { var x = (n === 1) ? 0 : (i / (n - 1)) * W; var y = H - (v / max) * (H - 2) - 1; return x.toFixed(1) + ',' + y.toFixed(1); });
    var subiu = vals[n - 1] > vals[Math.max(0, n - 2)];
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"><polyline points="' + pts.join(' ') + '" fill="none" stroke="' + (subiu ? '#FF8277' : '#35C27A') + '" stroke-width="1.4"/></svg>';
  }
  function tendenciaTexto(vals) {
    var n = vals.length; if (n < 2) return '<span class="tr-eq">—</span>';
    var a = vals[n - 1], b = vals[n - 2];
    if (a > b) return '<span class="tr-bad">piorando</span>';
    if (a < b) return '<span class="tr-good">melhorando</span>';
    return '<span class="tr-eq">estável</span>';
  }
  function contarTurnos(marcs) {
    var map = {};
    marcs.forEach(function (m) {
      var fi = m.fichas; if (!fi) return;
      var tur = fi.turno; if (tur !== 'manha' && tur !== 'noite') return;
      var e = map[fi.trator_id] || (map[fi.trator_id] = { manha: { n: 0, nome: '' }, noite: { n: 0, nome: '' } });
      e[tur].n++;
      if (fi.operadores && fi.operadores.nome && !e[tur].nome) e[tur].nome = fi.operadores.nome;
    });
    return map;
  }
  function alertaDiverg(c) {
    var a = c.manha.n, b = c.noite.n, hi = Math.max(a, b), lo = Math.min(a, b);
    return (hi >= 3 * lo) && (hi + lo) >= 4;
  }
  function dvRow(nome, turno, n, max) {
    var w = max > 0 ? Math.round(100 * n / max) : 0;
    return '<div class="dv-row"><div class="dv-op">' + escapeHtml(nome) + '<span class="dv-tur">turno da ' + turno + '</span></div>' +
      '<div class="dv-bar"><span style="width:' + w + '%"></span></div><div class="dv-n">' + n + '</div></div>';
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
    if (r.duvidas) {
      html += '<div class="duv-note">⚠️ <b>' + r.duvidas + (r.duvidas === 1 ? ' dúvida' : ' dúvidas') + '</b> para confirmar (um “X” sem observação que pode ser “não feito”). Confira na ficha e troque para defeito ou não feito.</div>';
    }
    var nConf = fichasConferir(fid);
    if (nConf) {
      html += '<div class="conf-note" data-go="#/fazenda/' + fid + '/conferir">📷 <b>' +
        nConf + (nConf === 1 ? ' ficha' : ' fichas') + '</b> para conferir nesta fazenda <span class="conf-note-cta">Abrir fila ›</span></div>';
    }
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
        (t.roda_2_turnos ? ' · <span class="tag">2 turnos</span>' : '') +
        (oleoAlerta(t.id) === 2 ? ' · <span class="tag oleo-late">óleo vencido</span>' : (oleoAlerta(t.id) === 1 ? ' · <span class="tag oleo-soon">óleo a trocar</span>' : '')) + '</div>' +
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

    // estado "trator parado" (manutenção / sem uso) — não conta como ficha faltando
    var par = state.parados[t.id];
    if (par && par.parado) {
      html += '<div class="parado-box">🛠️ <b>Trator parado</b>' + (par.desde ? ' desde ' + escapeHtml(formatBr(par.desde)) : '') +
        (par.motivo ? ' · ' + escapeHtml(par.motivo) : '') + '. Não conta como ficha faltando.' +
        (podeParar(t.fazenda_id) ? ' <button type="button" class="linklike btn-voltar-rodar" data-id="' + t.id + '">Voltar a rodar</button>' : '') + '</div>';
    } else if (podeParar(t.fazenda_id)) {
      html += '<div class="parado-acao"><button type="button" class="linklike btn-parar" data-id="' + t.id + '">Marcar trator como parado</button>' +
        '<div id="parar-form" class="troca-form hide"></div></div>';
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

    html += '<div class="section-title">Manutenção — óleo</div>';
    html += bloqueoOleo(t);

    var mostraTurnos = podeVerDiretoria() && t.roda_2_turnos;
    if (mostraTurnos) {
      html += '<div class="section-title">Comparação dos turnos</div>';
      html += '<div id="turnos-trator"><div class="loading" style="padding:14px">Carregando…</div></div>';
    }

    html += '<div class="section-title">Histórico</div>';
    html += '<div id="hist-trator"><div class="loading" style="padding:14px">Carregando histórico…</div></div>';

    el.view.innerHTML = html;
    bindCards();
    carregarHistoricoTrator(tid);
    wireOleo(t);
    wireParado(t);
    if (mostraTurnos) carregarTurnosTrator(t);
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

  // Histórico do trator: fichas recebidas + pendências resolvidas (só leitura)
  function carregarHistoricoTrator(tid) {
    if (!document.getElementById('hist-trator')) return;
    Promise.all([
      sb.from('fichas')
        .select('id,semana_inicio,turno,tipo_ficha,horimetro,horimetro_2,foto_path,enviada_em,operadores(nome)')
        .eq('trator_id', tid).order('semana_inicio', { ascending: false }).order('enviada_em', { ascending: false }),
      sb.from('pendencias')
        .select('id,aberta_em,resolvida_em,observacao,tipo,gravidade_base,itens(descricao,codigo),profiles(nome)')
        .eq('trator_id', tid).eq('status', 'resolvida').order('resolvida_em', { ascending: false })
    ]).then(function (res) {
      var box = document.getElementById('hist-trator'); if (!box) return;
      var fichas = (res[0] && res[0].data) || [];
      var resolvidas = (res[1] && res[1].data) || [];
      var h = '';

      h += '<div class="hist-sub">Fichas recebidas (' + fichas.length + ')</div>';
      if (!fichas.length) {
        h += '<div class="hist-empty">Nenhuma ficha recebida ainda.</div>';
      } else {
        h += '<div class="hist-fichas">' + fichas.map(function (fi, i) {
          var tur = { manha: 'manhã', noite: 'noite', unico: 'turno único' }[fi.turno] || fi.turno || '';
          var op = (fi.operadores && fi.operadores.nome) ? fi.operadores.nome : 'Operador não identificado';
          var tipo = fi.tipo_ficha === 'quinzenal' ? 'Quinzenal' : 'Diária';
          var hor = '';
          if (fi.horimetro != null) hor = 'Horímetro: ' + formatHoras(fi.horimetro);
          if (fi.horimetro_2 != null) hor += (hor ? ' · ' : 'Horímetro: ') + formatHoras(fi.horimetro_2);
          return '<div class="hist-ficha">' +
            '<div class="hf-thumb' + (fi.foto_path ? ' foto-click' : '') + '" id="hf-' + i + '"><div class="ph">📷</div></div>' +
            '<div class="hf-info">' +
              '<div class="hf-top"><b>Semana de ' + escapeHtml(formatBr(fi.semana_inicio) || '—') + '</b> <span class="tag">' + tipo + '</span></div>' +
              '<div class="hf-meta">' + escapeHtml(op) + (tur ? ' · ' + tur : '') + '</div>' +
              (hor ? '<div class="hf-meta">' + escapeHtml(hor) + '</div>' : '') +
            '</div></div>';
        }).join('') + '</div>';
      }

      h += '<div class="hist-sub">Pendências resolvidas (' + resolvidas.length + ')</div>';
      if (!resolvidas.length) {
        h += '<div class="hist-empty">Nenhuma pendência resolvida ainda.</div>';
      } else {
        h += '<div class="hist-res">' + resolvidas.map(function (p) {
          var it = p.itens || {};
          var titulo = (it.codigo === 'GERAL') ? (p.observacao || 'Problema geral') : (it.descricao || '(item)');
          var quem = (p.profiles && p.profiles.nome) ? p.profiles.nome : '';
          return '<div class="hist-res-item">' +
            '<div class="hr-desc">✓ ' + escapeHtml(titulo) + '</div>' +
            '<div class="hr-meta">Aberta em ' + escapeHtml(formatBr(p.aberta_em) || '—') +
              ' · resolvida em ' + escapeHtml(formatBr(p.resolvida_em) || '—') +
              (quem ? ' · por ' + escapeHtml(quem) : '') + '</div>' +
          '</div>';
        }).join('') + '</div>';
      }

      box.innerHTML = h;

      fichas.forEach(function (fi, i) {
        if (!fi.foto_path) return;
        sb.storage.from('fichas').createSignedUrl(fi.foto_path, 3600).then(function (s) {
          var url = (s && s.data) ? s.data.signedUrl : '';
          var t = document.getElementById('hf-' + i); if (!t || !url) return;
          var ph = t.querySelector('.ph');
          if (ph) { ph.style.backgroundImage = 'url(' + url + ')'; ph.classList.add('has'); ph.textContent = ''; }
          t.addEventListener('click', function () { abrirZoom(url); });
        });
      });
    }).catch(function () {
      var b = document.getElementById('hist-trator');
      if (b) b.innerHTML = '<div class="hist-empty">Não consegui carregar o histórico.</div>';
    });
  }

  function formatHoras(n) {
    if (n == null) return '';
    var s = String(n).replace('.', ',');
    return s + ' h';
  }

  /* ---------- Bloco de óleo na tela do trator ---------- */
  function oleoClasse(estado) {
    return { vencida: 'o-late', proxima: 'o-soon', emdia: 'o-ok', sem_registro: 'o-none', sem_leitura: 'o-none' }[estado] || '';
  }
  function oleoTexto(s) {
    if (s.estado === 'sem_leitura') return 'Sem leitura de horímetro ainda';
    if (s.estado === 'sem_registro') return 'Sem registro de troca — registre a última para o aviso começar';
    var r = Math.round(s.restante), rod = Math.round(s.rodadas);
    if (s.estado === 'vencida') return 'Troca VENCIDA — passou ' + (-r) + ' h (rodou ' + rod + ' h desde a última)';
    if (s.estado === 'proxima') return 'Trocar em breve — faltam ' + r + ' h';
    return 'Em dia — faltam ' + r + ' h';
  }
  function bloqueoOleo(t) {
    var atual = state.horimetros[t.id];
    var h = '<div class="oleo-box">';
    h += '<div class="oleo-atual">Horímetro atual: <b>' + (atual ? formatHoras(atual.valor) : '— (sem leitura quinzenal ainda)') + '</b></div>';
    OLEO_TIPOS.forEach(function (o) {
      var s = statusOleo(t.id, o.k);
      var tr = s.troca ? '<div class="oleo-ult">última troca: ' + escapeHtml(formatBr(s.troca.data)) + ' · ' + escapeHtml(formatHoras(s.troca.horimetro)) + '</div>' : '';
      h += '<div class="oleo-row ' + oleoClasse(s.estado) + '">' +
        '<div class="oleo-nome">' + o.nome + '<span class="oleo-int">troca a cada ' + s.intervalo + ' h</span>' + tr + '</div>' +
        '<div class="oleo-stat">' + escapeHtml(oleoTexto(s)) + '</div>' +
        '</div>';
    });
    // lista das trocas já registradas (com corrigir/excluir para quem pode)
    var lista = state.trocas.filter(function (x) { return x.trator_id === t.id; })
      .slice().sort(function (a, b) { return (b.data || '').localeCompare(a.data || ''); });
    if (lista.length) {
      h += '<div class="trocas-lista"><div class="tl-tit">Trocas registradas</div>';
      lista.forEach(function (x) {
        h += '<div class="tl-row"><div class="tl-info">' + escapeHtml(nomeTipoOleo(x.tipo)) +
          ' · ' + escapeHtml(formatBr(x.data)) + ' · ' + escapeHtml(formatHoras(x.horimetro)) + '</div>';
        if (podeEditarTroca() && x.id) {
          h += '<div class="tl-acts"><button type="button" class="linklike tl-edit" data-id="' + x.id + '">Corrigir</button>' +
            '<button type="button" class="linklike tl-del" data-id="' + x.id + '">Excluir</button></div>';
        }
        h += '</div>';
      });
      h += '</div>';
    }
    h += '<div id="oleo-dica" class="oleo-dica hide"></div>';
    if (podeRegistrarTroca(t.fazenda_id)) {
      h += '<button type="button" id="btn-troca" class="btn btn-ghost" style="margin-top:6px">Registrar troca de óleo</button>';
      h += '<div id="troca-form" class="troca-form hide"></div>';
    } else {
      h += '<div id="troca-form" class="troca-form hide"></div>';
    }
    h += '</div>';
    return h;
  }
  function wireOleo(t) {
    // dica: alguma OBS da ficha falando de óleo (só informativo, não registra nada)
    sb.from('marcacoes').select('observacao,fichas!inner(trator_id,semana_inicio)')
      .eq('fichas.trator_id', t.id)
      .or('observacao.ilike.%óleo%,observacao.ilike.%oleo%')
      .then(function (r) {
        var box = document.getElementById('oleo-dica');
        if (!box || !r || r.error || !r.data || !r.data.length) return;
        var rows = r.data.slice().sort(function (a, b) {
          return ((b.fichas && b.fichas.semana_inicio) || '').localeCompare((a.fichas && a.fichas.semana_inicio) || '');
        });
        var txt = rows[0].observacao || '';
        if (!txt) return;
        box.innerHTML = '💡 Dica da ficha: “' + escapeHtml(txt) + '”';
        box.classList.remove('hide');
      });
    var btn = document.getElementById('btn-troca');
    if (btn) btn.addEventListener('click', function () {
      var box = document.getElementById('troca-form');
      if (!box) return;
      if (!box.classList.contains('hide')) { box.classList.add('hide'); return; }
      abrirFormTroca(t, null);
    });
    // corrigir / excluir trocas já registradas
    Array.prototype.forEach.call(document.querySelectorAll('.tl-edit'), function (b) {
      b.addEventListener('click', function () {
        var tr = findTroca(b.getAttribute('data-id'));
        if (tr) abrirFormTroca(t, tr);
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tl-del'), function (b) {
      b.addEventListener('click', function () {
        var tr = findTroca(b.getAttribute('data-id'));
        if (!tr) return;
        confirmar('Excluir esta troca?',
          nomeTipoOleo(tr.tipo) + ' · ' + formatBr(tr.data) + ' · ' + formatHoras(tr.horimetro) + '. O aviso será recalculado.',
          'Excluir', function () { excluirTroca(t, tr.id); });
      });
    });
  }
  function findTroca(id) { for (var i = 0; i < state.trocas.length; i++) if (state.trocas[i].id === id) return state.trocas[i]; return null; }

  // abre o formulário de troca; se 'troca' vier, é correção (update), senão é novo (insert)
  function abrirFormTroca(t, troca) {
    var box = document.getElementById('troca-form');
    if (!box) return;
    var atual = state.horimetros[t.id];
    box.innerHTML =
      '<div class="field"><label for="tr-tipo">Qual óleo foi trocado?</label><select id="tr-tipo" class="inp">' +
        '<option value="motor">Óleo do motor</option><option value="hidraulico">Óleo hidráulico</option></select></div>' +
      '<div class="conf-grid2">' +
        '<div class="field"><label for="tr-data">Data da troca</label><input id="tr-data" class="inp" type="date"></div>' +
        '<div class="field"><label for="tr-hor">Horímetro no dia</label><input id="tr-hor" class="inp" type="number" step="0.1" inputmode="decimal"></div>' +
      '</div>' +
      '<div id="tr-msg" class="conf-msg"></div>' +
      '<button type="button" id="tr-salvar" class="btn btn-primary">' + (troca ? 'Salvar correção' : 'Salvar troca') + '</button>';
    box.classList.remove('hide');
    document.getElementById('tr-tipo').value = troca ? troca.tipo : 'motor';
    document.getElementById('tr-data').value = troca ? troca.data : new Date().toISOString().slice(0, 10);
    document.getElementById('tr-hor').value = troca ? troca.horimetro : (atual ? atual.valor : '');
    document.getElementById('tr-salvar').addEventListener('click', function () { salvarTroca(t, troca ? troca.id : null); });
  }
  function salvarTroca(t, editandoId) {
    var msg = document.getElementById('tr-msg');
    var tipo = val('tr-tipo'), data = val('tr-data'), hor = numOrNull('tr-hor');
    if (!data) { msgErro(msg, 'Escolha a data da troca.'); return; }
    if (hor == null) { msgErro(msg, 'Informe o horímetro do dia da troca.'); return; }
    var btn = document.getElementById('tr-salvar'); btn.disabled = true;
    msg.className = 'conf-msg'; msg.textContent = 'Salvando…';
    var done = function (r) {
      if (r.error) { btn.disabled = false; msgErro(msg, 'Não consegui salvar: ' + r.error.message); return; }
      carregarManutencao().then(function () { viewTrator(t.id); }).catch(function () { viewTrator(t.id); });
    };
    if (editandoId) {
      sb.from('trocas_oleo').update({
        tipo: tipo, data: data, horimetro: hor,
        alterada_por: state.profile.id, alterada_em: new Date().toISOString()
      }).eq('id', editandoId).then(done);
    } else {
      sb.from('trocas_oleo').insert({
        cliente_id: state.profile.cliente_id, fazenda_id: t.fazenda_id, trator_id: t.id,
        tipo: tipo, data: data, horimetro: hor, registrada_por: state.profile.id
      }).then(done);
    }
  }
  function excluirTroca(t, id) {
    sb.from('trocas_oleo').delete().eq('id', id).then(function (r) {
      if (r.error) { alerta('Não consegui excluir: ' + r.error.message); return; }
      carregarManutencao().then(function () { viewTrator(t.id); }).catch(function () { viewTrator(t.id); });
    });
  }

  /* ---------- Trator parado (manutenção / sem uso) ---------- */
  function wireParado(t) {
    var bp = document.querySelector('.btn-parar');
    if (bp) bp.addEventListener('click', function () {
      var box = document.getElementById('parar-form'); if (!box) return;
      if (!box.classList.contains('hide')) { box.classList.add('hide'); return; }
      box.innerHTML =
        '<div class="conf-grid2">' +
          '<div class="field"><label for="pa-desde">Parado desde</label><input id="pa-desde" class="inp" type="date"></div>' +
          '<div class="field"><label for="pa-motivo">Motivo (opcional)</label><input id="pa-motivo" class="inp" type="text" placeholder="ex.: em manutenção"></div>' +
        '</div>' +
        '<div id="pa-msg" class="conf-msg"></div>' +
        '<button type="button" id="pa-salvar" class="btn btn-primary">Confirmar trator parado</button>';
      box.classList.remove('hide');
      document.getElementById('pa-desde').value = new Date().toISOString().slice(0, 10);
      document.getElementById('pa-salvar').addEventListener('click', function () { salvarParado(t); });
    });
    var bv = document.querySelector('.btn-voltar-rodar');
    if (bv) bv.addEventListener('click', function () {
      confirmar('Voltar a rodar?', 'O trator volta a contar para as fichas e para o painel.', 'Voltar a rodar', function () {
        sb.from('tratores').update({ parado: false, parado_desde: null, parado_motivo: null }).eq('id', t.id).then(function (r) {
          if (r.error) { alerta('Não consegui salvar: ' + r.error.message); return; }
          delete state.parados[t.id]; viewTrator(t.id);
        });
      });
    });
  }
  function salvarParado(t) {
    var msg = document.getElementById('pa-msg');
    var desde = val('pa-desde'), motivo = val('pa-motivo').trim();
    if (!desde) { msgErro(msg, 'Escolha a data em que parou.'); return; }
    var bs = document.getElementById('pa-salvar'); bs.disabled = true;
    msg.className = 'conf-msg'; msg.textContent = 'Salvando…';
    sb.from('tratores').update({ parado: true, parado_desde: desde, parado_motivo: motivo || null }).eq('id', t.id).then(function (r) {
      if (r.error) { bs.disabled = false; msgErro(msg, 'Não consegui salvar: ' + r.error.message); return; }
      state.parados[t.id] = { parado: true, desde: desde, motivo: motivo || null };
      viewTrator(t.id);
    });
  }

  // Comparação dos turnos na tela do trator (últimas 4 semanas)
  function carregarTurnosTrator(t) {
    var box = document.getElementById('turnos-trator'); if (!box) return;
    var desde = semanasRecentes(4)[0].iniISO;
    sb.from('marcacoes').select('fichas!inner(trator_id,turno,semana_inicio,operadores(nome))')
      .eq('fichas.trator_id', t.id).gte('fichas.semana_inicio', desde)
      .then(function (r) {
        var b = document.getElementById('turnos-trator'); if (!b) return;
        var marcs = (r && !r.error && r.data) ? r.data : [];
        var c = contarTurnos(marcs)[t.id] || { manha: { n: 0, nome: '' }, noite: { n: 0, nome: '' } };
        var max = Math.max(c.manha.n, c.noite.n);
        var h = '<div class="dir-card"><div class="dir-card-sub">Problemas anotados na ficha — últimas 4 semanas. O mesmo trator, duas pessoas cuidando.</div>';
        h += '<div class="dv-rows">' +
          dvRow(c.manha.nome || 'Turno da manhã', 'manhã', c.manha.n, max) +
          dvRow(c.noite.nome || 'Turno da noite', 'noite', c.noite.n, max) + '</div>';
        if (alertaDiverg(c)) {
          h += '<div class="dv-aviso">⚠ <b>Muita divergência entre os turnos.</b> Um anota bastante e o outro quase nada. ' +
            'Pode ser que a máquina rode diferente em cada turno — ou que um dos dois não esteja fazendo o checklist. Confira e decide.</div>';
        }
        h += '</div>';
        b.innerHTML = h;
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

  // linha da pendência na tela do trator: clicável, abre o detalhe.
  // comLocal = true mostra também a fazenda e o trator (usado nas listas gerais).
  function pendRow(p, comLocal) {
    var c = gravClass(p.gravidade_base);
    var it = p.itens || {};
    var geral = ehGeral(it);
    var titulo = geral ? (p.observacao || 'Problema geral') : (it.descricao || '(item)');
    var obsLinha = (!geral && p.observacao) ? '<div class="pend-obs">“' + escapeHtml(p.observacao) + '”</div>' : '';
    var sub = (geral ? 'Geral' : 'Item ' + escapeHtml(it.codigo || '')) + ' · aberta em ' + formatBr(p.aberta_em);
    var local = '';
    if (comLocal) {
      var trNum = (p.tratores && p.tratores.numero) ? p.tratores.numero : '';
      local = '<div class="pend-local">📍 ' + escapeHtml(nomeFaz(p.fazenda_id)) +
        (trNum ? ' · Trator ' + escapeHtml(trNum) : '') + '</div>';
    }
    return '<div class="pend ' + c + '" data-go="#/pendencia/' + p.id + '">' +
      '<div class="pend-top"><div class="pend-main">' +
        local +
        '<div class="pend-desc">' + escapeHtml(titulo) + '</div>' +
        obsLinha +
        '<div class="pend-sub">' + tipoTag(p.tipo) + escapeHtml(sub) + '</div>' +
      '</div><span class="gpill ' + c + '">' + gravLabel(p.gravidade_base) + '</span><span class="chev">›</span></div>' +
      '<div class="pend-foot">' + prazoTag(p.prazo) +
        '<button class="btn btn-ghost btn-resolver" data-id="' + p.id + '">Marcar resolvido</button>' +
      '</div></div>';
  }

  /* ---------- Tela: Lista filtrada de pendências (atalhos da Visão geral) ---------- */
  function ordenarPends(a, b) {
    var pa = a.gravidade_base === 'grave' ? 0 : (a.gravidade_base === 'medio' ? 1 : 2);
    var pb = b.gravidade_base === 'grave' ? 0 : (b.gravidade_base === 'medio' ? 1 : 2);
    if (pa !== pb) return pa - pb;
    var da = diasRestantes(a.prazo), db = diasRestantes(b.prazo);
    if (da === null) da = 9999; if (db === null) db = 9999;
    return da - db;
  }
  function filtrarPendencias(filtro, fazId) {
    return state.pendencias.filter(function (p) {
      if (fazId && p.fazenda_id !== fazId) return false;
      if (filtro === 'graves') return p.gravidade_base === 'grave';
      if (filtro === 'atrasadas') { var d = diasRestantes(p.prazo); return d !== null && d < 0; }
      if (filtro === 'duvidas') return p.tipo === 'duvida';
      return true; // abertas
    }).sort(ordenarPends);
  }
  function barraFiltros(filtro, fazId) {
    var abas = [['abertas', 'Todas'], ['graves', 'Graves'], ['atrasadas', 'Atrasadas'], ['duvidas', 'Dúvidas']];
    var sufFaz = fazId ? ('/' + fazId) : '';
    var chips = abas.map(function (a) {
      var on = (a[0] === filtro) ? ' on' : '';
      return '<a class="filtro-chip' + on + '" href="#/lista/' + a[0] + sufFaz + '">' + a[1] + '</a>';
    }).join('');
    var opts = '<option value="">Todas as fazendas</option>' + state.fazendas.map(function (f) {
      return '<option value="' + f.id + '"' + (f.id === fazId ? ' selected' : '') + '>' + escapeHtml(f.nome) + '</option>';
    }).join('');
    return '<div class="lista-filtros"><div class="filtro-chips">' + chips + '</div>' +
      '<select id="filtro-faz" class="inp filtro-faz" data-filtro="' + filtro + '">' + opts + '</select></div>';
  }
  function listaVazia(filtro) {
    var frases = {
      abertas: 'Nenhuma pendência aberta. 👍',
      graves: 'Nenhuma pendência grave.',
      atrasadas: 'Nenhuma pendência atrasada.',
      duvidas: 'Nenhuma dúvida para confirmar.'
    };
    return '<div class="empty"><div class="big">' + (frases[filtro] || 'Nada por aqui.') + '</div></div>';
  }
  function contarGrupo(lista) {
    var g = 0, a = 0;
    lista.forEach(function (p) {
      if (p.gravidade_base === 'grave') g++;
      var d = diasRestantes(p.prazo); if (d !== null && d < 0) a++;
    });
    return { total: lista.length, graves: g, atrasadas: a };
  }
  // fazendas/tratores mais urgentes primeiro: mais atrasadas, depois mais graves
  function ordenarGrupos(a, b) {
    if (b.atrasadas !== a.atrasadas) return b.atrasadas - a.atrasadas;
    if (b.graves !== a.graves) return b.graves - a.graves;
    return b.total - a.total;
  }
  function viewLista(filtro, fazId) {
    var titulos = { abertas: 'Pendências abertas', graves: 'Pendências graves', atrasadas: 'Pendências atrasadas', duvidas: 'Dúvidas a confirmar' };
    if (!titulos[filtro]) filtro = 'abertas';
    if (fazId && !find(state.fazendas, fazId)) fazId = '';
    var html = crumb([['#/painel', 'Painel'], [null, titulos[filtro]]]);
    html += '<div class="section-title">' + titulos[filtro] + '</div>';
    html += barraFiltros(filtro, fazId);
    var lista = filtrarPendencias(filtro, fazId);
    if (!lista.length) { html += listaVazia(filtro); el.view.innerHTML = html; bindCards(); ligarFiltroFaz(); return; }

    // agrupa: fazenda › trator › pendências
    var porFaz = {};
    lista.forEach(function (p) { (porFaz[p.fazenda_id] || (porFaz[p.fazenda_id] = [])).push(p); });
    var fazes = Object.keys(porFaz).map(function (fid) {
      var c = contarGrupo(porFaz[fid]); c.fid = fid; c.arr = porFaz[fid]; return c;
    }).sort(ordenarGrupos);

    if (fazes.length > 1) {
      html += '<div class="casc-tools"><button type="button" id="btn-toggle-tudo" class="btn btn-ghost" data-exp="1">Recolher tudo</button></div>';
    }

    fazes.forEach(function (fz) {
      var porTrat = {};
      fz.arr.forEach(function (p) { (porTrat[p.trator_id] || (porTrat[p.trator_id] = [])).push(p); });
      var trats = Object.keys(porTrat).map(function (tid) {
        var c = contarGrupo(porTrat[tid]); c.tid = tid; c.arr = porTrat[tid]; return c;
      }).sort(ordenarGrupos);

      var fMeta = fz.total + (fz.total === 1 ? ' pendência' : ' pendências') +
        (fz.graves ? ' · <span class="casc-g">🔴 ' + fz.graves + (fz.graves === 1 ? ' grave' : ' graves') + '</span>' : '') +
        (fz.atrasadas ? ' · <span class="casc-a">⏰ ' + fz.atrasadas + (fz.atrasadas === 1 ? ' atrasada' : ' atrasadas') + '</span>' : '');
      html += '<div class="casc-faz">' +
        '<div class="casc-fh" data-toggle="fz-' + fz.fid + '"><span class="casc-caret">▾</span>' +
          '<span class="casc-fname">' + escapeHtml(nomeFaz(fz.fid)) + '</span>' +
          '<span class="casc-fmeta">' + fMeta + '</span></div>' +
        '<div class="casc-fb" id="fz-' + fz.fid + '">';
      trats.forEach(function (tr) {
        var t = find(state.tratores, tr.tid);
        var nome = t ? ('Trator ' + t.numero) : 'Trator';
        var modelo = (t && t.modelo) ? (t.modelo + ' · ') : '';
        var tMeta = modelo + tr.total + (tr.total === 1 ? ' pendência' : ' pendências') +
          (tr.graves ? ' · <span class="casc-g">🔴 ' + tr.graves + '</span>' : '');
        html += '<div class="casc-trat">' +
          '<div class="casc-th" data-toggle="tr-' + fz.fid + '-' + tr.tid + '"><span class="casc-caret">▾</span>' +
            '<span class="casc-tname">' + escapeHtml(nome) + '</span>' +
            '<span class="casc-tmeta">' + tMeta + '</span></div>' +
          '<div class="casc-tb" id="tr-' + fz.fid + '-' + tr.tid + '">';
        tr.arr.slice().sort(ordenarPends).forEach(function (p) { html += pendRow(p, false); });
        html += '</div></div>';
      });
      html += '</div></div>';
    });

    el.view.innerHTML = html;
    bindCards();
    bindResolver();
    // recolher/abrir cada grupo
    Array.prototype.forEach.call(document.querySelectorAll('.casc-fh, .casc-th'), function (h) {
      h.addEventListener('click', function () {
        var body = document.getElementById(h.getAttribute('data-toggle')); if (!body) return;
        var col = body.classList.toggle('hide');
        var car = h.querySelector('.casc-caret'); if (car) car.textContent = col ? '▸' : '▾';
      });
    });
    var bt = document.getElementById('btn-toggle-tudo');
    if (bt) bt.addEventListener('click', function () {
      var exp = bt.getAttribute('data-exp') === '1'; // está aberto → recolher
      Array.prototype.forEach.call(document.querySelectorAll('.casc-fb, .casc-tb'), function (b) { b.classList.toggle('hide', exp); });
      Array.prototype.forEach.call(document.querySelectorAll('.casc-caret'), function (c) { c.textContent = exp ? '▸' : '▾'; });
      bt.setAttribute('data-exp', exp ? '0' : '1');
      bt.textContent = exp ? 'Abrir tudo' : 'Recolher tudo';
    });
    ligarFiltroFaz();
  }
  function ligarFiltroFaz() {
    var selF = document.getElementById('filtro-faz');
    if (selF) selF.addEventListener('change', function () {
      var f = this.getAttribute('data-filtro');
      location.hash = '#/lista/' + f + (this.value ? '/' + this.value : '');
    });
  }
  function viewListaOleo() {
    var trats = state.tratores.filter(function (t) { return oleoAlerta(t.id) > 0; })
      .sort(function (a, b) { return oleoAlerta(b.id) - oleoAlerta(a.id); });
    var html = crumb([['#/painel', 'Painel'], [null, 'Óleo a trocar']]);
    html += '<div class="section-title">Óleo a trocar</div>';
    if (!trats.length) {
      html += '<div class="empty"><div class="big">Nenhum trator no aviso de óleo. 👍</div></div>';
    } else {
      html += '<div class="cards">';
      trats.forEach(function (t) { html += cardTrator(t); });
      html += '</div>';
    }
    el.view.innerHTML = html;
    bindCards();
  }
  // liga os botões "Marcar resolvido" de uma lista; ao resolver, redesenha a rota atual
  function bindResolver() {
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

  /* ---------- Tela: Detalhe da pendência ---------- */
  function viewPendencia(id) {
    var p = find(state.pendencias, id);
    if (!p) { location.hash = '#/painel'; return; }
    var t = find(state.tratores, p.trator_id);
    var f = find(state.fazendas, p.fazenda_id);
    var it = p.itens || {};
    var c = gravClass(p.gravidade_base);
    var geral = ehGeral(it);
    var detTitulo = geral ? (p.observacao || 'Problema geral') : (it.descricao || '(item)');

    var html = crumb([['#/painel', 'Painel'],
      ['#/fazenda/' + p.fazenda_id, f ? f.nome : 'Fazenda'],
      ['#/trator/' + p.trator_id, t ? 'Trator ' + t.numero : 'Trator'],
      [null, 'Pendência']]);

    html += '<div class="det">' +
      '<div class="det-h"><div>' +
        '<div class="det-code">' + (geral ? 'Geral · não identificado' : 'Item ' + escapeHtml(it.codigo || '') + ' · ' + escapeHtml(catNome(it.categoria))) + '</div>' +
        '<div class="det-desc">' + escapeHtml(detTitulo) + '</div>' +
      '</div><span class="gpill ' + c + '">' + gravLabel(p.gravidade_base) + '</span></div>' +
      '<div class="det-tags">' + tipoTag(p.tipo) + prazoTag(p.prazo) + '</div>' +
      '<div class="det-grid">' +
        detRow('Apontado por', '<span id="det-apont" class="muted">Carregando...</span>') +
        (geral ? '' : detRow('Observação', p.observacao ? '“' + escapeHtml(p.observacao) + '”' : '<span class="muted">Sem observação.</span>')) +
        (p.vezes > 1 ? detRow('Repetiu', '<b>' + p.vezes + '×</b> — apareceu em mais de uma semana') : '') +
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
        'A pendência “' + detTitulo + '” sai da lista de abertas. Você consegue ver depois no histórico.',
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

    // de qual ficha veio (operador, turno, foto) — lê das marcações + Storage
    sb.from('marcacoes').select('observacao,fichas!inner(turno,semana_inicio,foto_path,trator_id,operadores(nome))')
      .eq('item_id', p.item_id).eq('fichas.trator_id', p.trator_id)
      .then(function (r) {
        var ap = document.getElementById('det-apont');
        var fo = document.getElementById('det-foto');
        var rows = (r && !r.error && r.data) ? r.data : [];
        rows.sort(function (a, b) {
          var sa = (a.fichas && a.fichas.semana_inicio) || '', sb2 = (b.fichas && b.fichas.semana_inicio) || '';
          return sb2.localeCompare(sa); // mais recente primeiro
        });
        if (ap) {
          if (!rows.length) { ap.className = 'muted'; ap.textContent = 'Sem ficha ligada a esta pendência.'; }
          else {
            ap.className = '';
            ap.innerHTML = rows.map(function (m) {
              var fi = m.fichas || {};
              var op = fi.operadores && fi.operadores.nome ? fi.operadores.nome : 'Operador não identificado';
              var tur = { manha: 'manhã', noite: 'noite', unico: 'turno único' }[fi.turno] || fi.turno || '';
              return escapeHtml(op) + (tur ? ' <span class="turno">' + tur + '</span>' : '') +
                (fi.semana_inicio ? ' <span class="muted">· semana de ' + formatBr(fi.semana_inicio) + '</span>' : '');
            }).join('<br>');
          }
        }
        if (fo) {
          var comFoto = rows.filter(function (m) { return m.fichas && m.fichas.foto_path; });
          if (!comFoto.length) {
            fo.innerHTML = '<div class="foto"><div class="ph">📷</div><div class="ft">Sem foto desta ficha.</div></div>';
          } else {
            fo.innerHTML = comFoto.map(function (m, i) {
              return '<div class="foto foto-click" id="det-foto-' + i + '"><div class="ph">📷</div>' +
                '<div class="ft">Ficha de ' + escapeHtml(formatBr(m.fichas.semana_inicio) || '') +
                '<small>Toque para ampliar.</small></div></div>';
            }).join('');
            comFoto.forEach(function (m, i) {
              sb.storage.from('fichas').createSignedUrl(m.fichas.foto_path, 3600).then(function (s) {
                var url = (s && s.data) ? s.data.signedUrl : '';
                var box = document.getElementById('det-foto-' + i);
                if (!box || !url) return;
                var ph = box.querySelector('.ph');
                if (ph) { ph.style.backgroundImage = 'url(' + url + ')'; ph.classList.add('has'); ph.textContent = ''; }
                box.addEventListener('click', function () { abrirZoom(url); });
              });
            });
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
  // itens visíveis na Configuração (esconde o "GERAL", usado só na conferência)
  function itensChecklist() { return state.itens.filter(function (it) { return it.codigo !== 'GERAL'; }); }
  // categorias que são de implemento (o defeito acompanha o implemento, não o trator)
  var CAT_IMPLEMENTO = ['pulverizador', 'podadeira', 'rocadeira', 'transbordo', 'adubadeira', 'barra_herbicida'];
  function itemEhImplemento(it) { return it && CAT_IMPLEMENTO.indexOf(it.categoria) >= 0; }

  /* ---------- Configurações ---------- */
  function gravLabel(g) { return { grave: 'Grave', medio: 'Médio', leve: 'Leve' }[g] || g; }
  function gravClass(g) { return { grave: 'g', medio: 'm', leve: 'l' }[g] || 'l'; }
  // etiqueta do tipo da pendência (Defeito / Dúvida / Não feito)
  function tipoTag(t) {
    var map = { defeito: ['Defeito', 't-defeito'], duvida: ['Dúvida', 't-duvida'], nao_feito: ['Não feito', 't-naofeito'] };
    var x = map[t]; return x ? '<span class="ttag ' + x[1] + '">' + x[0] + '</span>' : '';
  }
  function ehGeral(it) { return it && it.codigo === 'GERAL'; }
  function gravPrazo(g) { return { grave: 2, medio: 7, leve: 14 }[g]; }

  function viewConfigMenu() {
    var secoes = [
      ['gravidade', 'Itens e gravidade', itensChecklist().length + ' itens · mudar gravidade e prazo', true],
      ['oleo', 'Troca de óleo', 'Motor ' + intervaloDe('motor') + ' h · hidráulico ' + intervaloDe('hidraulico') + ' h', podeEditarIntervalos()],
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
    html += '<div class="cfg-note">Por enquanto são editáveis a gravidade dos itens e os intervalos de troca de óleo. O cadastro de fazendas, tratores, operadores e usuários vem numa próxima etapa — esta tela serve para consultar.</div>';
    html += '<div class="cfg-logout"><button id="cfg-sair" class="btn btn-ghost">Sair da conta</button></div>';
    el.view.innerHTML = html;
    bindCards();
    var cs = document.getElementById('cfg-sair');
    if (cs) cs.addEventListener('click', function () {
      sb.auth.signOut().then(function () { location.reload(); });
    });
  }

  function viewConfigOleo() {
    var pode = podeEditarIntervalos();
    var html = crumb([['#/painel', 'Painel'], ['#/config', 'Configurações'], [null, 'Troca de óleo']]);
    html += '<div class="section-title">Intervalos de troca de óleo</div>';
    html += '<div class="cfg-note">De quantas em quantas horas trocar cada óleo. O sistema usa isso com a última troca registrada em cada trator para avisar quando a troca está próxima ou vencida.</div>';
    html += '<div class="oleo-cfg">';
    html += '<div class="field"><label for="int-motor">Óleo do motor (horas)</label>' +
      '<input id="int-motor" class="inp" type="number" min="1" step="1" inputmode="numeric" value="' + intervaloDe('motor') + '"' + (pode ? '' : ' disabled') + '></div>';
    html += '<div class="field"><label for="int-hidr">Óleo hidráulico (horas)</label>' +
      '<input id="int-hidr" class="inp" type="number" min="1" step="1" inputmode="numeric" value="' + intervaloDe('hidraulico') + '"' + (pode ? '' : ' disabled') + '></div>';
    html += '<div id="int-msg" class="conf-msg"></div>';
    if (pode) html += '<button type="button" id="int-salvar" class="btn btn-primary">Salvar intervalos</button>';
    else html += '<div class="cfg-note">Você pode consultar, mas só o dono, o chefe de frotas ou o administrador mudam esses valores.</div>';
    html += '</div>';
    el.view.innerHTML = html;
    bindCards();
    var bs = document.getElementById('int-salvar');
    if (bs) bs.addEventListener('click', salvarIntervalos);
  }

  function salvarIntervalos() {
    var msg = document.getElementById('int-msg');
    var m = parseInt(val('int-motor'), 10), hi = parseInt(val('int-hidr'), 10);
    if (!m || m < 1 || !hi || hi < 1) { msgErro(msg, 'Informe valores de horas maiores que zero.'); return; }
    var bs = document.getElementById('int-salvar'); bs.disabled = true;
    msg.className = 'conf-msg'; msg.textContent = 'Salvando…';
    sb.from('manutencao_intervalos').upsert([
      { cliente_id: state.profile.cliente_id, tipo: 'motor', horas: m },
      { cliente_id: state.profile.cliente_id, tipo: 'hidraulico', horas: hi }
    ], { onConflict: 'cliente_id,tipo' }).then(function (r) {
      if (r.error) { bs.disabled = false; msgErro(msg, 'Não consegui salvar: ' + r.error.message); return; }
      state.intervalos.motor = m; state.intervalos.hidraulico = hi;
      alerta('Intervalos salvos: motor ' + m + ' h, hidráulico ' + hi + ' h.');
      location.hash = '#/config';
    });
  }

  function viewItensGravidade() {
    var html = crumb([['#/painel', 'Painel'], ['#/config', 'Configurações'], [null, 'Itens e gravidade']]);
    var itensCl = itensChecklist();
    html += '<div class="section-title">Itens do checklist (' + itensCl.length + ')</div>';
    if (!itensCl.length) {
      html += '<div class="empty"><div class="big">Nenhum item carregado.</div></div>';
      el.view.innerHTML = html; return;
    }
    html += '<div class="cfg-sub">Toque num grupo para abrir. Dentro, toque num item para mudar a gravidade.</div>';

    // agrupa por categoria
    var mapa = {};
    itensCl.forEach(function (it) {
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
    var ok = 0, i = 0, avisos = [];
    function fim() {
      var partes = [];
      if (ok) partes.push(ok + (ok === 1 ? ' ficha enviada' : ' fichas enviadas') + ' — já ' + (ok === 1 ? 'está' : 'estão') + ' na <a href="#/conferir">fila de conferência</a>.');
      if (avisos.length) partes.push('<div class="send-dup">' + avisos.join('<br>') + '</div>');
      status.className = 'send-status' + (ok ? ' ok' : (avisos.length ? ' err' : ''));
      status.innerHTML = partes.join(' ') || 'Nada para enviar.';
      e.target.value = '';
    }
    function next() {
      if (i >= files.length) { fim(); return; }
      status.className = 'send-status';
      status.textContent = 'Conferindo e enviando ' + (i + 1) + ' de ' + files.length + '…';
      var file = files[i];
      file.arrayBuffer().then(sha256Hex).then(function (hash) {
        return checarFotoDuplicada(hash).then(function (dupMsg) {
          if (dupMsg) { avisos.push('⚠ ' + dupMsg + ' (não reenviei)'); i++; next(); return; }
          return resizeImage(file, 1600, 0.7).then(function (blob) {
            var path = state.profile.cliente_id + '/' + fazId + '/' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.jpg';
            return sb.storage.from('fichas').upload(path, blob, { contentType: 'image/jpeg', upsert: false }).then(function (up) {
              if (up.error) throw up.error;
              return sb.from('envios').insert({
                cliente_id: state.profile.cliente_id, fazenda_id: fazId, foto_path: path,
                foto_hash: hash, enviado_por: state.profile.id, status: 'pendente'
              });
            });
          }).then(function (ins) {
            if (ins && ins.error) throw ins.error;
            ok++; i++; next();
          });
        });
      }).catch(function (err) {
        status.className = 'send-status err';
        status.textContent = 'Erro ao enviar a foto ' + (i + 1) + ': ' + (err.message || err) + '. Tente de novo.';
      });
    }
    next();
  }

  // SHA-256 do conteúdo (hex), usado para reconhecer foto idêntica
  function hexByte(n) { return (n < 16 ? '0' : '') + n.toString(16); }
  function sha256Hex(buf) {
    return crypto.subtle.digest('SHA-256', buf).then(function (h) {
      var b = new Uint8Array(h), s = '';
      for (var k = 0; k < b.length; k++) s += hexByte(b[k]);
      return s;
    });
  }
  // devolve uma mensagem se a foto (mesmo hash) já existir; senão null.
  // Resiliente: se a coluna foto_hash ainda não existir (016 não rodada), não bloqueia.
  function checarFotoDuplicada(hash) {
    if (!hash) return Promise.resolve(null);
    return Promise.all([
      sb.from('envios').select('fazenda_id,enviado_em,status').eq('foto_hash', hash).limit(1),
      sb.from('fichas').select('enviada_em,semana_inicio,tratores(fazenda_id)').eq('foto_hash', hash).limit(1)
    ]).then(function (res) {
      var e = res[0], f = res[1];
      if ((e && e.error) || (f && f.error)) { console.warn('Foto duplicada: checagem indisponível', (e && e.error) || (f && f.error)); return null; }
      if (e.data && e.data[0]) {
        var ev = e.data[0];
        return 'Esta foto já foi enviada em ' + formatBrDataHora(ev.enviado_em) + ' (' + nomeFaz(ev.fazenda_id) + ', aguardando conferência).';
      }
      if (f.data && f.data[0]) {
        var fi = f.data[0];
        var fid = fi.tratores && fi.tratores.fazenda_id;
        var quando = fi.enviada_em ? formatBrDataHora(fi.enviada_em) : formatBr(fi.semana_inicio);
        return 'Esta foto já foi enviada em ' + quando + ' (' + nomeFaz(fid) + ', já lançada).';
      }
      return null;
    }).catch(function (err) { console.warn('Foto duplicada: checagem falhou', err); return null; });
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
  function viewConferir(fid) {
    var faz = fid ? find(state.fazendas, fid) : null;
    var html = faz
      ? crumb([['#/painel', 'Painel'], ['#/fazenda/' + fid, faz.nome], [null, 'Conferir fichas']])
      : crumb([['#/painel', 'Painel'], [null, 'Conferir fichas']]);
    html += '<div class="section-title">Fichas aguardando conferência' + (faz ? ' · ' + escapeHtml(faz.nome) : '') + '</div>';
    html += '<div id="conf-list"><div class="loading" style="padding:18px">Carregando…</div></div>';
    el.view.innerHTML = html;
    var q = sb.from('envios').select('id,fazenda_id,foto_path,enviado_em,status').eq('status', 'pendente');
    if (fid) q = q.eq('fazenda_id', fid);
    q.order('enviado_em', { ascending: true })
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

  var IMPLEMENTO_TIPOS = ['Pulverizador', 'Transbordo', 'Roçadeira', 'Podadeira', 'Barra de herbicida', 'Adubadeira', 'Carreta', 'Outro'];
  var confProxN = 0;

  function viewConferencia(id) {
    var html = crumb([['#/painel', 'Painel'], ['#/conferir', 'Conferir'], [null, 'Conferência']]);
    html += '<div class="section-title">Conferir ficha</div>';
    html += '<div id="conf-detail"><div class="loading" style="padding:18px">Carregando…</div></div>';
    el.view.innerHTML = html;
    // garante os operadores carregados (são usados no formulário)
    var prep = (state.operadores === null)
      ? sb.from('operadores').select('id,nome,fazenda_id,ativo').order('nome').then(function (r) { state.operadores = r.data || []; })
      : Promise.resolve();
    prep.then(function () {
      return sb.from('envios').select('id,fazenda_id,foto_path,foto_hash,enviado_em,status').eq('id', id).single();
    }).then(function (r) {
      var box = document.getElementById('conf-detail'); if (!box) return;
      if (r.error || !r.data) { box.innerHTML = '<div class="empty"><div class="big">Ficha não encontrada.</div></div>'; return; }
      var ev = r.data;
      sb.storage.from('fichas').createSignedUrl(ev.foto_path, 3600).then(function (s) {
        var url = (s && s.data) ? s.data.signedUrl : '';
        montarConferencia(box, ev, url);
      });
    });
  }

  function montarConferencia(box, ev, url) {
    var trats = state.tratores.filter(function (t) { return t.fazenda_id === ev.fazenda_id; });
    if (!trats.length) trats = state.tratores.slice();
    trats.sort(function (a, b) { return String(a.numero).localeCompare(String(b.numero)); });
    var ops = (state.operadores || []).filter(function (o) { return o.fazenda_id === ev.fazenda_id; });

    var h = '';
    h += '<div class="conf-faz2">' + escapeHtml(nomeFaz(ev.fazenda_id)) + ' · enviada em ' + formatBrDataHora(ev.enviado_em) + '</div>';
    h += '<div class="conf-layout">';

    // coluna da foto + descartar
    h += '<div class="conf-foto-col">';
    h += '<div class="conf-photo" id="conf-photo"><div class="ph">📷 carregando…</div></div>';
    h += '<div class="conf-descartar"><button type="button" id="btn-descartar" class="btn btn-ghost">Descartar ficha</button>';
    h += '<div id="descartar-box" class="descartar-box hide"><div class="dc-q">Por que descartar? (a foto fica guardada)</div>' +
      '<button type="button" class="btn btn-ghost" data-motivo="repetida">Repetida</button>' +
      '<button type="button" class="btn btn-ghost" data-motivo="ilegivel">Ilegível</button>' +
      '<button type="button" class="btn btn-ghost" data-motivo="outro">Outro motivo</button></div></div>';
    h += '</div>';

    // coluna do formulário
    h += '<div class="conf-form-col">';
    h += '<div class="conf-ia"><button type="button" id="btn-ler-ia" class="btn btn-ghost">✨ Ler com IA</button>' +
      '<span class="conf-ia-hint">pré-preenche o formulário pela foto; você confere e ajusta.</span></div>';
    h += '<div id="conf-ia-msg" class="conf-ia-msg hide"></div>';
    h += '<div class="conf-sec">Dados da ficha</div>';
    h += '<div class="field"><label>Tipo da ficha</label><div class="conf-radio">' +
      '<label><input type="radio" name="tf" value="diaria" checked> Diária</label>' +
      '<label><input type="radio" name="tf" value="quinzenal"> Quinzenal</label></div></div>';
    h += '<div class="conf-grid2">';
    h += '<div class="field"><label for="conf-trator">Trator</label><select id="conf-trator" class="inp"><option value="">Escolher…</option>' +
      trats.map(function (t) { return '<option value="' + t.id + '">' + escapeHtml(t.numero + (t.modelo ? ' · ' + t.modelo : '')) + '</option>'; }).join('') + '</select></div>';
    h += '<div class="field"><label for="conf-operador">Operador</label><select id="conf-operador" class="inp"><option value="">Escolher…</option>' +
      ops.map(function (o) { return '<option value="' + o.id + '">' + escapeHtml(o.nome) + '</option>'; }).join('') +
      '<option value="__novo__">+ novo operador…</option></select>' +
      '<input id="conf-op-novo" class="inp hide" type="text" placeholder="nome do novo operador" style="margin-top:8px"></div>';
    h += '</div>';
    h += '<div class="conf-grid2">';
    h += '<div class="field"><label for="conf-semana">Semana (segunda-feira)</label><input id="conf-semana" class="inp" type="date"></div>';
    h += '<div class="field"><label for="conf-turno">Turno</label><select id="conf-turno" class="inp"><option value="unico">Único</option><option value="manha">Manhã</option><option value="noite">Noite</option></select></div>';
    h += '</div>';
    // implementos (escolhidos pelo número, do cadastro)
    h += '<div class="field"><label>Implemento</label><div class="conf-impl" id="impl-1">' + selImplementoById(1, ev.fazenda_id) + '</div>';
    h += '<div class="conf-impl hide" id="impl-2"><label class="impl-lbl">2º implemento (caso do 1194)</label>' + selImplementoById(2, ev.fazenda_id) + '</div>';
    h += '<button type="button" id="btn-add-impl" class="linklike">+ adicionar 2º implemento</button></div>';
    // horímetro (só quinzenal)
    h += '<div id="conf-horbox" class="conf-grid2 hide">' +
      '<div class="field"><label for="conf-hor1">Horímetro 1ª quinzena</label><input id="conf-hor1" class="inp" type="number" step="0.1" inputmode="decimal"></div>' +
      '<div class="field"><label for="conf-hor2">Horímetro 2ª quinzena</label><input id="conf-hor2" class="inp" type="number" step="0.1" inputmode="decimal"></div></div>';
    // avisos
    h += '<div id="conf-warn-turnos" class="conf-warn hide">⚠ Este trator roda em 2 turnos — escolha manhã ou noite.</div>';
    h += '<div id="conf-warn-rep" class="conf-warn hide">⚠ Já existe ficha deste trator nesta semana e turno.</div>';
    // problemas
    h += '<div class="conf-sec">Problemas encontrados</div>';
    h += '<div id="conf-probs"></div>';
    h += '<button type="button" id="btn-add-prob" class="btn btn-ghost">+ adicionar problema</button>';
    h += '<div id="conf-msg" class="conf-msg"></div>';
    h += '<button type="button" id="btn-lancar" class="btn btn-primary" style="margin-top:14px">Confirmar e lançar</button>';
    h += '</div>'; // form-col
    h += '</div>'; // layout
    box.innerHTML = h;

    // foto + zoom
    var ph = document.getElementById('conf-photo');
    if (url) { ph.style.backgroundImage = 'url(' + url + ')'; ph.classList.add('has'); ph.innerHTML = ''; ph.addEventListener('click', function () { abrirZoom(url); }); }
    else { ph.innerHTML = '<div class="ph">Não consegui abrir a foto.</div>'; }

    // interações
    confProxN = 0;
    adicionarProblema();
    document.getElementById('btn-add-prob').addEventListener('click', adicionarProblema);
    document.getElementById('conf-probs').addEventListener('click', function (e) {
      var del = e.target.closest ? e.target.closest('.prob-del') : null;
      if (del) { var row = del.closest('.prob-row'); if (row) row.parentNode.removeChild(row); }
    });
    on('tf', 'change', function () {
      document.getElementById('conf-horbox').classList.toggle('hide', radioVal('tf') !== 'quinzenal');
    }, true);
    document.getElementById('conf-trator').addEventListener('change', function () {
      var t = find(state.tratores, this.value);
      var turnos = t && t.roda_2_turnos;
      document.getElementById('conf-warn-turnos').classList.toggle('hide', !turnos);
      if (turnos && document.getElementById('conf-turno').value === 'unico') document.getElementById('conf-turno').value = 'manha';
      checarRepetida();
    });
    document.getElementById('conf-semana').addEventListener('change', checarRepetida);
    document.getElementById('conf-turno').addEventListener('change', checarRepetida);
    document.getElementById('conf-operador').addEventListener('change', function () {
      document.getElementById('conf-op-novo').classList.toggle('hide', this.value !== '__novo__');
    });
    document.getElementById('btn-add-impl').addEventListener('click', function () {
      document.getElementById('impl-2').classList.remove('hide'); this.classList.add('hide');
    });
    [1, 2].forEach(function (n) {
      var selN = document.getElementById('conf-impl-sel-' + n);
      if (selN) selN.addEventListener('change', function () {
        var novo = document.getElementById('conf-impl-novo-' + n);
        if (novo) novo.classList.toggle('hide', this.value !== '__novo__');
      });
    });
    document.getElementById('btn-descartar').addEventListener('click', function () {
      document.getElementById('descartar-box').classList.toggle('hide');
    });
    Array.prototype.forEach.call(document.querySelectorAll('#descartar-box [data-motivo]'), function (b) {
      b.addEventListener('click', function () { descartarFicha(ev, b.getAttribute('data-motivo')); });
    });
    document.getElementById('btn-lancar').addEventListener('click', function () { lancarConferencia(ev); });
    document.getElementById('btn-ler-ia').addEventListener('click', function () { lerComIA(ev); });
  }

  /* ---------- Leitor automático (IA) — pré-preenche a conferência ---------- */
  function iaMsg(texto, classe) {
    var m = document.getElementById('conf-ia-msg'); if (!m) return;
    m.className = 'conf-ia-msg' + (classe ? ' ' + classe : '');
    m.innerHTML = texto;
    m.classList.remove('hide');
  }
  function lerComIA(ev) {
    var btn = document.getElementById('btn-ler-ia'); if (!btn) return;
    btn.disabled = true; var txtAntes = btn.textContent; btn.textContent = 'Lendo a foto…';
    iaMsg('Lendo a foto com a IA… pode levar alguns segundos.', '');
    sb.functions.invoke('ler-ficha', { body: { envio_id: ev.id } }).then(function (r) {
      btn.disabled = false; btn.textContent = txtAntes;
      var d = r && r.data;
      if (r && r.error && !d) {
        iaMsg('Não consegui usar a leitura automática agora. Pode preencher à mão normalmente.', 'err');
        return;
      }
      if (!d) { iaMsg('A leitura não voltou nada. Preencha à mão.', 'err'); return; }
      if (d.erro === 'sem_chave') {
        iaMsg('A leitura por IA ainda não está ligada (falta a chave). Preencha à mão por enquanto.', 'warn');
        return;
      }
      if (d.erro) {
        iaMsg('A leitura falhou (' + escapeHtml(d.erro) + '). Preencha à mão; nada foi perdido.', 'err');
        return;
      }
      preencherComLeitura(ev, d);
    }).catch(function () {
      btn.disabled = false; btn.textContent = txtAntes;
      iaMsg('Não consegui usar a leitura automática agora. Pode preencher à mão normalmente.', 'err');
    });
  }

  function normNumMaquina(s) {
    var d = String(s == null ? '' : s).replace(/\D/g, '');
    if (d.length < 3) return d;
    var n3 = d.slice(-3);
    var grupo = d.slice(0, -3);
    if (grupo.length === 1) grupo = '0' + grupo;
    if (!grupo) grupo = '';
    return grupo ? (grupo + '-' + n3) : n3;
  }
  function acharPorNumero(lista, num) {
    if (!num) return null;
    var alvo = normNumMaquina(num);
    for (var i = 0; i < lista.length; i++) {
      if (lista[i].numero === num || normNumMaquina(lista[i].numero) === alvo) return lista[i];
    }
    return null;
  }
  function acharOperador(ops, nome) {
    if (!nome) return null;
    var n = String(nome).trim().toLowerCase();
    var i;
    for (i = 0; i < ops.length; i++) if (String(ops[i].nome).trim().toLowerCase() === n) return ops[i];
    for (i = 0; i < ops.length; i++) {
      var o = String(ops[i].nome).trim().toLowerCase();
      if (o.indexOf(n) >= 0 || n.indexOf(o.split(' ')[0]) >= 0) return ops[i];
    }
    return null;
  }
  function acharItem(codigo) {
    if (codigo == null) return null;
    var c = String(codigo).trim().toUpperCase();
    for (var i = 0; i < state.itens.length; i++) {
      if (String(state.itens[i].codigo).trim().toUpperCase() === c) return state.itens[i];
    }
    return null;
  }
  // categoria do cadastro a partir da sigla do código (PV -> pulverizador, RC -> rocadeira…)
  function categoriaDaSigla(sigla) {
    if (!sigla) return null;
    var s = String(sigla).trim().toUpperCase();
    for (var i = 0; i < state.itens.length; i++) {
      var code = String(state.itens[i].codigo).toUpperCase();
      var pref = code.replace(/[0-9].*$/, '');
      if (pref && pref === s) return state.itens[i].categoria;
    }
    return null;
  }
  // casa o item lido: 1º pelo código do cadastro (TR04, PV19); como reserva, se vier só o
  // número impresso, casa por numero_ficha (prefere trator; depois a seção do implemento lida).
  function acharItemLeitura(it, secaoCat) {
    var porCodigo = acharItem(it && it.codigo);
    if (porCodigo) return porCodigo;
    var raw = (it && it.codigo != null) ? String(it.codigo).trim() : '';
    var nf = raw.replace(/\D/g, '');
    if (!nf) return null;
    var alvo = String(parseInt(nf, 10));
    var cand = state.itens.filter(function (x) {
      return String(x.numero_ficha) === alvo && String(x.codigo).toUpperCase() !== 'GERAL';
    });
    if (!cand.length) return null;
    if (cand.length === 1) return cand[0];
    var trat = cand.filter(function (x) { return x.categoria === 'trator'; });
    if (trat.length) return trat[0];
    if (secaoCat) { var s = cand.filter(function (x) { return x.categoria === secaoCat; }); if (s.length) return s[0]; }
    return cand[0];
  }
  function setRadio(name, valor) {
    var e = document.querySelector('input[name="' + name + '"][value="' + valor + '"]');
    if (e) { e.checked = true; return true; }
    return false;
  }

  function preencherComLeitura(ev, d) {
    var avisos = [];
    var trats = state.tratores.filter(function (t) { return t.fazenda_id === ev.fazenda_id; });
    var ops = (state.operadores || []).filter(function (o) { return o.fazenda_id === ev.fazenda_id; });

    if (d.tipo_ficha === 'quinzenal' || d.tipo_ficha === 'diaria') {
      setRadio('tf', d.tipo_ficha);
      document.getElementById('conf-horbox').classList.toggle('hide', d.tipo_ficha !== 'quinzenal');
    }
    var tnum = d.trator && d.trator.numero;
    var trator = acharPorNumero(trats, tnum) || acharPorNumero(state.tratores, tnum);
    if (trator) {
      var selT = document.getElementById('conf-trator'); selT.value = trator.id;
      var evc = document.createEvent('HTMLEvents'); evc.initEvent('change', true, false); selT.dispatchEvent(evc);
      if (d.trator && d.trator.confianca === 'duvida') avisos.push('confira o <b>trator</b> (leitura em dúvida)');
    } else if (tnum) {
      avisos.push('não achei o trator "<b>' + escapeHtml(tnum) + '</b>" no cadastro — escolha na lista');
    }
    var onome = d.operador && d.operador.nome;
    var op = acharOperador(ops, onome);
    if (op) {
      document.getElementById('conf-operador').value = op.id;
      if (d.operador && d.operador.confianca === 'duvida') avisos.push('confira o <b>operador</b>');
    } else if (onome) {
      avisos.push('operador "<b>' + escapeHtml(onome) + '</b>" não está no cadastro — escolha ou crie');
    }
    if (d.semana_inicio && /^\d{4}-\d{2}-\d{2}$/.test(d.semana_inicio)) {
      document.getElementById('conf-semana').value = d.semana_inicio;
      if (d.semana_confianca === 'duvida') avisos.push('confira a <b>semana</b>');
    } else {
      avisos.push('não consegui ler a <b>semana</b> — preencha a segunda-feira');
    }
    if (d.turno === 'unico' || d.turno === 'manha' || d.turno === 'noite') {
      document.getElementById('conf-turno').value = d.turno;
    }
    if (d.horimetro != null && document.getElementById('conf-hor1')) document.getElementById('conf-hor1').value = d.horimetro;
    if (d.horimetro_2 != null && document.getElementById('conf-hor2')) document.getElementById('conf-hor2').value = d.horimetro_2;

    var imps = (d.implementos || []).filter(function (x) { return x && x.numero; });
    if (imps.length >= 2) { document.getElementById('impl-2').classList.remove('hide'); var ba = document.getElementById('btn-add-impl'); if (ba) ba.classList.add('hide'); }
    imps.slice(0, 2).forEach(function (imp, idx) {
      var n = idx + 1;
      var achado = acharPorNumero(state.implementos.filter(function (o) { return o.fazenda_id === ev.fazenda_id; }), imp.numero) ||
                   acharPorNumero(state.implementos, imp.numero);
      var sel = document.getElementById('conf-impl-sel-' + n);
      if (sel && achado) { sel.value = achado.id; }
      else if (imp.numero) { avisos.push('implemento "<b>' + escapeHtml(imp.numero) + '</b>" não está no cadastro — escolha na lista'); }
    });
    // seção do implemento lida pelo título impresso da folha (ex.: PULVERIZADOR = PV)
    var secaoCat = categoriaDaSigla(d.secao_implemento);
    if (!imps.length && d.secao_implemento) {
      avisos.push('implemento em branco — a folha é de <b>' + escapeHtml(catNome(secaoCat) || String(d.secao_implemento)) + '</b>; escolha qual');
    }

    document.getElementById('conf-probs').innerHTML = '';
    confProxN = 0;
    var naoCasados = [];
    var naoVerificados = [];
    var criouProb = 0;
    (d.itens || []).forEach(function (it) {
      if (!it) return;
      var m = it.marca;
      var obs = it.obs ? String(it.obs).trim() : '';
      var alerta = m === 'X' || m === 'N' || m === 'duvida' || m === 'ok_vermelho';
      // item em branco SEM observação = "não verificado" (só informativo, não vira pendência)
      if (!alerta && !obs) {
        if (m === 'branco' || !m) {
          var inv = acharItemLeitura(it, secaoCat);
          naoVerificados.push(inv ? inv.codigo : (it.codigo || it.descricao || '?'));
        }
        return;
      }
      var item = acharItemLeitura(it, secaoCat);
      if (!item) {
        if (obs) naoCasados.push((it.codigo ? (it.codigo + ': ') : '') + obs);
        else if (it.descricao) naoCasados.push(it.descricao + ' (' + (m || '?') + ')');
        return;
      }
      adicionarProblema();
      var rows = document.querySelectorAll('#conf-probs .prob-row');
      var row = rows[rows.length - 1];
      var n = row.getAttribute('data-n');
      var selItem = row.querySelector('.prob-item');
      selItem.value = item.id;
      var evc = document.createEvent('HTMLEvents'); evc.initEvent('change', true, false); selItem.dispatchEvent(evc);
      var tipo = (it.confianca === 'duvida' || m === 'duvida' || m === 'ok_vermelho') ? 'duvida' : 'defeito';
      setRadio('pt' + n, tipo);
      var dias = it.dias || [];
      Array.prototype.forEach.call(row.querySelectorAll('.prob-dias input'), function (c) {
        if (dias.indexOf(c.value) >= 0) c.checked = true;
      });
      var obsFinal = obs;
      if (!obsFinal && m === 'ok_vermelho') obsFinal = 'marcado "OK" em caneta vermelha';
      row.querySelector('.prob-obs').value = obsFinal;
      criouProb++;
    });
    if (criouProb === 0) adicionarProblema();

    var extras = naoCasados.slice();
    if (d.observacoes_gerais && String(d.observacoes_gerais).trim()) extras.unshift(String(d.observacoes_gerais).trim());
    if (extras.length) avisos.push('observações sem item certo (lance como "Geral"): ' + escapeHtml(extras.join(' · ')));
    if (d.aviso && String(d.aviso).trim()) avisos.push(escapeHtml(String(d.aviso).trim()));

    var cab = '✨ Pré-preenchido pela IA. <b>Confira tudo</b> antes de lançar.';
    if (avisos.length) cab += '<ul class="conf-ia-list"><li>' + avisos.join('</li><li>') + '</li></ul>';
    if (naoVerificados.length) cab += '<div class="conf-ia-nv">Não verificados (em branco, sem observação — não viram pendência): ' + escapeHtml(naoVerificados.join(', ')) + '</div>';
    iaMsg(cab, avisos.length ? 'warn' : 'ok');
  }

  function selImplementoById(n, fazendaId) {
    var imps = state.implementos.filter(function (o) { return o.fazenda_id === fazendaId; });
    var tipos = IMPLEMENTO_TIPOS.map(function (t) { return '<option value="' + escapeHtml(t) + '">' + escapeHtml(t) + '</option>'; }).join('');
    return '<select id="conf-impl-sel-' + n + '" class="inp impl-sel" data-n="' + n + '"><option value="">— nenhum —</option>' +
      imps.map(function (o) { return '<option value="' + o.id + '">' + escapeHtml(o.numero + (o.tipo ? ' · ' + o.tipo : '')) + '</option>'; }).join('') +
      '<option value="__novo__">+ novo implemento…</option></select>' +
      '<div id="conf-impl-novo-' + n + '" class="impl-novo hide">' +
      '<input id="conf-impl-num-' + n + '" class="inp" type="text" placeholder="número (ex.: 02-154)">' +
      '<select id="conf-impl-tipo-' + n + '" class="inp"><option value="">Tipo…</option>' + tipos + '</select></div>';
  }
  function rotuloImpl(n) {
    var s = document.getElementById('conf-impl-sel-' + n);
    if (!s) return 'Implemento ' + n;
    if (s.value === '__novo__') { var num = val('conf-impl-num-' + n); return num ? ('Novo: ' + num) : ('Implemento ' + n); }
    if (s.value) { var o = s.options[s.selectedIndex]; return o ? o.text : ('Implemento ' + n); }
    return 'Implemento ' + n;
  }
  function segundoImplementoAtivo() {
    var b = document.getElementById('impl-2');
    return b && !b.classList.contains('hide');
  }
  function preencherProbImpl(sel) {
    sel.innerHTML = '<option value="1">' + escapeHtml(rotuloImpl(1)) + '</option>' +
      (segundoImplementoAtivo() ? '<option value="2">' + escapeHtml(rotuloImpl(2)) + '</option>' : '') +
      '<option value="t">É do trator</option>';
  }

  function optionsItensHTML() {
    var mapa = {};
    state.itens.forEach(function (it) { var c = it.categoria || 'outros'; (mapa[c] || (mapa[c] = [])).push(it); });
    var cats = Object.keys(mapa).sort(function (a, b) { var d = catOrdem(a) - catOrdem(b); return d !== 0 ? d : a.localeCompare(b); });
    var html = '<option value="">Escolher item…</option>';
    cats.forEach(function (c) {
      var its = mapa[c].slice().sort(function (a, b) { return (a.numero_ficha || 0) - (b.numero_ficha || 0); });
      html += '<optgroup label="' + escapeHtml(catNome(c)) + '">';
      its.forEach(function (it) { html += '<option value="' + it.id + '">' + escapeHtml(it.codigo + ' · ' + it.descricao) + '</option>'; });
      html += '</optgroup>';
    });
    return html;
  }

  function adicionarProblema() {
    var n = ++confProxN;
    var dias = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
    var div = document.createElement('div');
    div.className = 'prob-row'; div.setAttribute('data-n', n);
    div.innerHTML =
      '<div class="field"><label>Item</label><select class="prob-item inp">' + optionsItensHTML() + '</select></div>' +
      '<div class="field prob-impl-wrap hide"><label>Em qual implemento?</label><select class="prob-impl inp"></select></div>' +
      '<div class="prob-tipo conf-radio">' +
        '<label><input type="radio" name="pt' + n + '" value="defeito" checked> Defeito</label>' +
        '<label><input type="radio" name="pt' + n + '" value="nao_feito"> Não foi feito</label>' +
        '<label><input type="radio" name="pt' + n + '" value="duvida"> Dúvida</label>' +
      '</div>' +
      '<div class="prob-dias"><span>Dias:</span>' + dias.map(function (d) { return '<label><input type="checkbox" value="' + d + '"> ' + d + '</label>'; }).join('') + '</div>' +
      '<div class="field"><label>Observação</label><input class="prob-obs inp" type="text" placeholder="o que foi anotado na ficha"></div>' +
      '<button type="button" class="prob-del">remover problema</button>';
    document.getElementById('conf-probs').appendChild(div);
    var itemSel = div.querySelector('.prob-item');
    itemSel.addEventListener('change', function () {
      var it = find(state.itens, this.value);
      var wrap = div.querySelector('.prob-impl-wrap');
      // só pergunta o implemento quando é item de implemento E há 2 implementos na ficha
      if (itemEhImplemento(it) && segundoImplementoAtivo()) {
        preencherProbImpl(div.querySelector('.prob-impl'));
        wrap.classList.remove('hide');
      } else { wrap.classList.add('hide'); }
    });
  }

  function coletarProblemas() {
    var out = [];
    Array.prototype.forEach.call(document.querySelectorAll('#conf-probs .prob-row'), function (row) {
      var item = row.querySelector('.prob-item').value;
      var obs = row.querySelector('.prob-obs').value.trim();
      if (!item && !obs) return; // linha vazia: ignora
      var tipo = 'defeito';
      var tr = row.querySelector('input[type=radio]:checked'); if (tr) tipo = tr.value;
      var dias = Array.prototype.filter.call(row.querySelectorAll('.prob-dias input:checked'), function () { return true; })
        .map(function (c) { return c.value; }).join(',');
      // a qual implemento o problema pertence: 1 / 2 / 't' (do trator)
      var itemObj = find(state.itens, item);
      var implChoice = 't';
      if (itemEhImplemento(itemObj)) {
        var wrap = row.querySelector('.prob-impl-wrap');
        var pi = row.querySelector('.prob-impl');
        implChoice = (wrap && !wrap.classList.contains('hide') && pi) ? pi.value : '1';
      }
      out.push({ item_id: item, tipo: tipo, dias: dias, obs: obs, implChoice: implChoice });
    });
    return out;
  }

  // resolve o implemento n: devolve o id (existente, recém-criado, ou null)
  function resolverImpl(n, fazendaId, cb) {
    var sel = val('conf-impl-sel-' + n);
    if (!sel) { cb(null); return; }
    if (sel !== '__novo__') { cb(sel); return; }
    var numero = val('conf-impl-num-' + n).trim();
    if (!numero) { cb(null); return; }
    var tipo = val('conf-impl-tipo-' + n) || null;
    sb.from('implementos').insert({ cliente_id: state.profile.cliente_id, fazenda_id: fazendaId, numero: numero, tipo: tipo })
      .select('id,fazenda_id,numero,tipo').single().then(function (r) {
        if (r.error) {
          // número já existe no cliente (índice único) → usa o que já está lá
          sb.from('implementos').select('id').eq('numero', numero).limit(1).then(function (f) {
            cb(f.data && f.data[0] ? f.data[0].id : null);
          });
          return;
        }
        state.implementos.push({ id: r.data.id, fazenda_id: r.data.fazenda_id, numero: r.data.numero, tipo: r.data.tipo, ativo: true });
        cb(r.data.id);
      });
  }

  function checarRepetida() {
    var tid = val('conf-trator'), semana = val('conf-semana'), turno = val('conf-turno');
    var w = document.getElementById('conf-warn-rep'); if (!w) return;
    if (!tid || !semana) { w.classList.add('hide'); return; }
    sb.from('fichas').select('id').eq('trator_id', tid).eq('semana_inicio', semana).eq('turno', turno).then(function (r) {
      w.classList.toggle('hide', !(r.data && r.data.length));
    });
  }

  function lancarConferencia(ev) {
    var msg = document.getElementById('conf-msg');
    var tid = val('conf-trator'), semana = val('conf-semana');
    if (!tid) { msgErro(msg, 'Escolha o trator.'); return; }
    if (!semana) { msgErro(msg, 'Informe a semana (a segunda-feira do período).'); return; }
    var trator = find(state.tratores, tid);
    var turno = val('conf-turno');
    var tipoFicha = radioVal('tf');
    var hor1 = tipoFicha === 'quinzenal' ? numOrNull('conf-hor1') : null;
    var hor2 = tipoFicha === 'quinzenal' ? numOrNull('conf-hor2') : null;
    var btn = document.getElementById('btn-lancar'); btn.disabled = true;
    msg.className = 'conf-msg'; msg.textContent = 'Lançando…';

    comOperador(trator, function (opId) {
      resolverImpl(1, trator.fazenda_id, function (impl1Id) {
        resolverImpl(2, trator.fazenda_id, function (impl2Id) {
          var ficha = {
            cliente_id: state.profile.cliente_id, trator_id: tid, operador_id: opId,
            semana_inicio: semana, turno: turno,
            implemento_id: impl1Id, implemento_2_id: impl2Id,
            tipo_ficha: tipoFicha, horimetro: hor1, horimetro_2: hor2,
            foto_path: ev.foto_path, foto_hash: ev.foto_hash || null, enviada_por: state.profile.id, status: 'conferida'
          };
          sb.from('fichas').insert(ficha).select('id').single().then(function (r) {
            if (r.error) {
              btn.disabled = false;
              if (r.error.code === '23505' || /duplicate|unique/i.test(r.error.message || ''))
                msgErro(msg, 'Já existe uma ficha deste trator nesta semana e turno (mesmo tipo). Se esta foto for repetida, use "Descartar ficha".');
              else msgErro(msg, 'Não consegui criar a ficha: ' + r.error.message);
              return;
            }
            processarPendencias(r.data.id, trator, impl1Id, impl2Id, coletarProblemas(), function () {
              sb.from('envios').update({ status: 'conferido', ficha_id: r.data.id }).eq('id', ev.id).then(function () {
                var volta = '#/fazenda/' + ev.fazenda_id + '/conferir';
                carregarTudo().then(function () { location.hash = volta; }).catch(function () { location.hash = volta; });
              });
            });
          });
        });
      });
    }, function (erro) { btn.disabled = false; msgErro(msg, erro); });
  }

  function comOperador(trator, done, falha) {
    var sel = val('conf-operador');
    if (sel !== '__novo__') { done(sel || null); return; }
    var nome = val('conf-op-novo').trim();
    if (!nome) { done(null); return; }
    sb.from('operadores').insert({ cliente_id: state.profile.cliente_id, fazenda_id: trator.fazenda_id, nome: nome }).select('id').single().then(function (r) {
      if (r.error) { falha('Não consegui cadastrar o operador: ' + r.error.message); return; }
      if (state.operadores) state.operadores.push({ id: r.data.id, nome: nome, fazenda_id: trator.fazenda_id, ativo: true });
      done(r.data.id);
    });
  }

  function processarPendencias(fichaId, trator, impl1Id, impl2Id, probs, done) {
    if (!probs.length) { done(); return; }
    var hoje = new Date().toISOString().slice(0, 10);
    // pendências abertas (do trator e dos implementos) para não duplicar
    sb.from('pendencias').select('id,item_id,implemento_id,trator_id,vezes,observacao').eq('status', 'aberta').then(function (rr) {
      var abertas = {};
      (rr.data || []).forEach(function (p) {
        if (p.implemento_id) abertas['i:' + p.implemento_id + ':' + p.item_id] = p;
        else if (p.trator_id === trator.id) abertas['t:' + p.item_id] = p;
      });
      var i = 0;
      (function next() {
        if (i >= probs.length) { done(); return; }
        var pr = probs[i]; var item = find(state.itens, pr.item_id);
        // a qual implemento o defeito pertence (null = é do trator)
        var implId = null;
        if (itemEhImplemento(item)) implId = pr.implChoice === '2' ? impl2Id : (pr.implChoice === 't' ? null : impl1Id);
        var chave = implId ? ('i:' + implId + ':' + pr.item_id) : ('t:' + pr.item_id);
        sb.from('marcacoes').insert({ ficha_id: fichaId, item_id: pr.item_id, dias: pr.dias || null, observacao: pr.obs || null, tipo: pr.tipo }).then(function () {
          var ex = abertas[chave];
          if (ex) {
            var novaObs = pr.obs ? ((ex.observacao ? ex.observacao + ' · ' : '') + pr.obs) : ex.observacao;
            sb.from('pendencias').update({ vezes: (ex.vezes || 1) + 1, ultima_em: hoje, observacao: novaObs }).eq('id', ex.id).then(function () { i++; next(); });
          } else {
            var nova = {
              cliente_id: state.profile.cliente_id, fazenda_id: trator.fazenda_id, trator_id: trator.id, item_id: pr.item_id,
              implemento_id: implId, gravidade_base: item ? item.gravidade : 'medio', tipo: pr.tipo, status: 'aberta',
              aberta_em: hoje, prazo: item ? addDias(hoje, item.prazo_dias || 0) : null, ultima_em: hoje, observacao: pr.obs || null
            };
            sb.from('pendencias').insert(nova).select('id').single().then(function (ins) {
              if (!ins.error && ins.data) abertas[chave] = { id: ins.data.id, item_id: pr.item_id, implemento_id: implId, trator_id: trator.id, vezes: 1, observacao: pr.obs || null };
              i++; next();
            });
          }
        });
      })();
    });
  }

  function descartarFicha(ev, motivo) {
    confirmar('Descartar esta ficha?', 'A foto continua guardada; nada é apagado. Motivo: ' + motivo + '.', 'Descartar', function () {
      sb.from('envios').update({ status: 'descartado', motivo_descarte: motivo }).eq('id', ev.id).then(function (r) {
        if (r.error) { alerta('Não consegui descartar: ' + r.error.message); return; }
        state.envios = state.envios.filter(function (e) { return e.id !== ev.id; });
        location.hash = '#/fazenda/' + ev.fazenda_id + '/conferir';
      });
    });
  }

  // utilitários da conferência
  function val(id) { var e = document.getElementById(id); return e ? e.value : ''; }
  function numOrNull(id) { var v = val(id); return v === '' ? null : (parseFloat(v.replace(',', '.')) || null); }
  function radioVal(name) { var e = document.querySelector('input[name="' + name + '"]:checked'); return e ? e.value : ''; }
  function msgErro(el2, texto) { el2.className = 'conf-msg err'; el2.textContent = texto; }
  function addDias(baseISO, n) { var d = new Date(baseISO + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
  function on(name, ev2, fn) { Array.prototype.forEach.call(document.querySelectorAll('input[name="' + name + '"]'), function (r) { r.addEventListener(ev2, fn); }); }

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
      c.addEventListener('click', function (e) { e.stopPropagation(); location.hash = c.getAttribute('data-go'); });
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
  document.getElementById('btn-diretoria').addEventListener('click', function () { location.hash = '#/diretoria'; });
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

  function pedirCriarSenha() {
    el.app.classList.add('hide');
    el.login.classList.remove('hide');
    setMode('recovery');   // reaproveita o formulário de senha (campo "nova" + salvar)
    el.nova.focus();
  }

  sb.auth.onAuthStateChange(function (event) {
    if (event === 'PASSWORD_RECOVERY') {
      recovering = true;
      inviting = false;
      pedirCriarSenha();
    } else if (event === 'SIGNED_IN' && inviteNaUrl && !inviting && !recovering) {
      // Convite: a pessoa entrou pelo link sem senha — pedir para criar a 1ª senha.
      inviting = true;
      pedirCriarSenha();
    }
  });

  sb.auth.getSession().then(function (r) {
    if (recovering || inviting) return;
    if (inviteNaUrl) { inviting = true; pedirCriarSenha(); return; }  // convite: cria senha antes de entrar
    if (r.data.session) iniciarApp();
    else { el.login.classList.remove('hide'); setMode('login'); el.email.focus(); }
  });
})();
