let consultaParaReagendar = null;
let profissionalReagendarAtual = null;

// Exceção: apenas o profissional de teste (id 6, fonoaudiologia) atende aos sábados e domingos
function atendeFimDeSemana(prof) {
  return prof?.registro === "CREFONO 00/0001" || Number(prof?.id) === 6;
}

/* =====================================================
   🔹 1. CONEXÃO COM O BANCO DE DADOS CENTRAL
===================================================== */
// Usa o cliente inicializado no arquivo supabase.js para evitar conflitos
const supabaseClient = window.supabaseClient;

/* =====================================================
   🔹 FUNÇÕES DO SUPABASE (Otimizadas)
===================================================== */

// Buscar consultas de um paciente específico (Filtro no Backend)
async function buscarConsultasPaciente(cpfPaciente) {
  const { data, error } = await supabaseClient
    .from("consultas")
    .select("*")
    .eq("paciente_cpf", cpfPaciente); // O banco filtra, economizando internet e memória

  if (error) {
    console.error("Erro ao buscar consultas:", error);
    return [];
  }
  return data || [];
}

// Buscar profissionais (Direto do Banco)
async function buscarProfissionais() {
  const { data, error } = await supabaseClient
    .from("profissionais")
    .select("*");

  if (error) {
    console.error("Erro ao buscar profissionais:", error);
    return [];
  }
  return data || [];
}

// Buscar prontuários (Direto do Banco)
async function buscarProntuarios() {
  const { data, error } = await supabaseClient
    .from("prontuarios")
    .select("*");

  if (error) {
    console.error("Erro ao buscar prontuários:", error);
    return [];
  }
  return data || [];
}

/* =====================================================
   🔹 CONTROLE DE SESSÃO SEGURO (SUPABASE AUTH)
===================================================== */

// Retorna os dados do usuário logado diretamente do banco, validando a sessão ativa
// E-mail interno de acesso: um por perfil, para cada um ter a própria senha
const DOMINIO_LOGIN = "login.portalintegrasaude.com.br";

async function getUsuarioLogado() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) return null;

  const user = session.user;

  // 1) Vínculo oficial obrigatório pelo auth_id
  const { data: paciente, error } = await supabaseClient
    .from('pacientes')
    .select('*')
    .eq('auth_id', user.id)
    .maybeSingle();

  if (error) {
    console.error("Erro ao buscar o paciente logado:", error);
    return null;
  }

  if (!paciente) {
    console.warn("Sessão ativa sem vínculo auth_id na tabela pacientes:", user.id);
    return null;
  }

  return paciente;
}

function getProfissionalLogado() {
  try {
    const prof = JSON.parse(localStorage.getItem("profissionalLogado"));
    // Garante que o objeto tenha uma estrutura mínima válida e não seja um resíduo do Firebase
    if (prof && prof.nome) {
      return prof;
    }
    return null;
  } catch {
    return null;
  }
}

/* =====================================================
   🔹 VERIFICAÇÃO DE SESSÃO AUTOMÁTICA
===================================================== */
async function verificarSessao() {
  const { data: { session } } = await window.supabaseClient.auth.getSession();
  const profissional = getProfissionalLogado();

  if (!session && !profissional) {
    return; // Ninguém logado, comportamento normal de visitante
  }

  // O Supabase já gerencia a validade do token.
  window.supabaseClient.auth.onAuthStateChange((event, session) => {
    // 👇 CORREÇÃO: Tiramos o 'SIGNED_OUT' daqui para acabar com o loop infinito!
    if (event === 'TOKEN_REFRESHED_FAILED') {
      alert("Sua sessão expirou por segurança. Faça login novamente.");
      encerrarSessao();
    }
  });
}

verificarSessao();

/* =====================================================
   🔹 ENCERRAR SESSÃO
===================================================== */

async function encerrarSessao() {
  await supabaseClient.auth.signOut(); // Destrói o token seguro no backend
  localStorage.removeItem("profissionalLogado"); // Limpa o resquício local
  window.location.href = "index.html";
}

window.sairDaConta = () => encerrarSessao();
window.sairDaContaProf = () => encerrarSessao();

/* =====================================================
   🔹 UTILITÁRIOS
===================================================== */

function formatarNome(nome) {
  return nome.toLowerCase().split(' ').map(palavra =>
    palavra.charAt(0).toUpperCase() + palavra.slice(1)
  ).join(' ');
}

function escaparHTML(texto) {
  if (texto === null || texto === undefined) return "";
  return String(texto)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/* =====================================================
   🔹 3. VARIÁVEIS GLOBAIS E DASHBOARD DO PACIENTE
===================================================== */
let profissionalAtual = null;
let dataSelecionada = null;
let horarioSelecionado = null;
let consultaParaCancelar = null;

function parseDataHoraConsultaMs(consulta) {
  if (!consulta || !consulta.data) return NaN;
  const [ano, mes, dia] = String(consulta.data).split("-").map(Number);
  const [h, m] = String(consulta.hora || "00:00").split(":").map(Number);
  return new Date(ano, (mes || 1) - 1, dia || 1, h || 0, m || 0).getTime();
}

async function avaliarBloqueioCancelamento(consulta, todasConsultasPaciente = null) {
  const agoraMs = Date.now();
  const inicioMs = parseDataHoraConsultaMs(consulta);
  const prazo24hMs = inicioMs - (24 * 60 * 60 * 1000);

  if (!consulta.is_pacote) {
    if (Number.isNaN(inicioMs) || agoraMs >= prazo24hMs) {
      return { bloqueado: true, motivo: "Prazo de 24h antes da consulta encerrado." };
    }
    return { bloqueado: false, motivo: "" };
  }

  // Busca todas as consultas do mesmo pacote para checar 1ª sessão e prazo de 24h dela
  let sessoesPacote = [];
  if (consulta.pacote_id) {
    if (Array.isArray(todasConsultasPaciente)) {
      sessoesPacote = todasConsultasPaciente.filter(c => c.pacote_id === consulta.pacote_id);
    } else {
      const { data } = await supabaseClient
        .from("consultas")
        .select("id, data, hora, status_geral, status_profissional, pacote_id")
        .eq("pacote_id", consulta.pacote_id);
      sessoesPacote = data || [];
    }
  } else {
    sessoesPacote = [consulta];
  }

  // Considera apenas sessões não canceladas para achar a 1ª sessão do pacote
  const ativasDoPacote = sessoesPacote
    .filter(c => c.status_geral !== "cancelada" && c.status_geral !== "cancelada_reembolso" && c.status_geral !== "cancelada_reembolsada")
    .sort((a, b) => parseDataHoraConsultaMs(a) - parseDataHoraConsultaMs(b));

  const primeiraSessao = ativasDoPacote[0] || consulta;
  const inicioPrimeiraMs = parseDataHoraConsultaMs(primeiraSessao);
  const prazoPrimeira24hMs = inicioPrimeiraMs - (24 * 60 * 60 * 1000);

  // 1) Se já existe sessão finalizada/ausente ou se o horário da 1ª sessão já passou/iniciou
  const houveSessaoRealizadaOuIniciada = sessoesPacote.some(c => {
    if (c.status_geral === "finalizada" || c.status_geral === "ausente") return true;
    const ms = parseDataHoraConsultaMs(c);
    return !Number.isNaN(ms) && agoraMs >= ms;
  });

  if (houveSessaoRealizadaOuIniciada) {
    return {
      bloqueado: true,
      motivo: "O pacote não pode mais ser cancelado após o início ou realização da 1ª sessão."
    };
  }

  // 2) Prazo de 24h antes da 1ª consulta do pacote
  if (Number.isNaN(inicioPrimeiraMs) || agoraMs >= prazoPrimeira24hMs) {
    return {
      bloqueado: true,
      motivo: "O prazo para cancelar o pacote encerrou (menos de 24h para a 1ª consulta)."
    };
  }

  // 3) Mantém também a trava de 24h da própria consulta clicada, por segurança
  if (Number.isNaN(inicioMs) || agoraMs >= prazo24hMs) {
    return {
      bloqueado: true,
      motivo: "Prazo de 24h antes da consulta encerrado."
    };
  }

  return { bloqueado: false, motivo: "" };
}

window.atualizarDashboardPaciente = async function () {
  const mural = document.getElementById("muralDeConsultas");
  if (!mural) return;

  const usuarioLogado = await getUsuarioLogado();
  if (!usuarioLogado) return;

  const fotoSidebar = document.getElementById("fotoPerfilSidebar");
  if (fotoSidebar && usuarioLogado.foto_perfil_url) {
    fotoSidebar.src = usuarioLogado.foto_perfil_url;
  }

  const minhasConsultas = await buscarConsultasPaciente(usuarioLogado.cpf);

  // Consultas 'agendada' cujo horário já passou vão para a aba certa (mesma regra do painel do profissional)
  const TOLERANCIA_MIN = 90;
  const agoraAuto = Date.now();
  minhasConsultas.forEach(c => {
    if (c.status_geral !== 'agendada') return;
    const [a, me, d] = c.data.split("-");
    const [hh, mm] = c.hora.split(":");
    const limite = new Date(a, me - 1, d, parseInt(hh), parseInt(mm)).getTime() + TOLERANCIA_MIN * 60 * 1000;
    if (agoraAuto >= limite) {
      c.status_geral = (c.status_profissional === 'na_sala') ? 'finalizada' : 'ausente';
    }
  });

  const menuPacote = document.getElementById('menuAgendarPacote');
  if (menuPacote) {
    menuPacote.style.display = 'block';
    const linkPacote = menuPacote.querySelector('a');
    if (linkPacote) {
      linkPacote.style.opacity = '1';
      linkPacote.style.cursor = 'pointer';
      linkPacote.removeAttribute('title');
      linkPacote.onclick = function (event) {
        event.preventDefault();
        abrirTermosPacote();
      };
    }
  }

  const totalConsultasText = document.getElementById("totalConsultasText");
  const proximaConsultaText = document.getElementById("proximaConsultaText");

  if (totalConsultasText) {
    const consultasValidas = minhasConsultas.filter(c => c.status_geral !== 'pendente_pagamento');
    totalConsultasText.innerText = consultasValidas.length;
  }

  const agora = new Date();
  let proximas = minhasConsultas.filter(c => {
    const [ano, mes, dia] = c.data.split("-");
    const [h, m] = c.hora.split(":");
    const dataC = new Date(ano, mes - 1, dia, parseInt(h), parseInt(m));
    return dataC >= agora && c.status_geral === 'agendada';
  });

  if (proximas.length > 0) {
    proximas.sort((a, b) => new Date(a.data + "T" + a.hora) - new Date(b.data + "T" + b.hora));
    const [ano, mes, dia] = proximas[0].data.split("-");
    if (proximaConsultaText) proximaConsultaText.innerText = `${dia}/${mes}/${ano} às ${proximas[0].hora}`;
  } else {
    if (proximaConsultaText) proximaConsultaText.innerText = "Nenhuma agendada";
  }

  // 👇 NOVO: CALCULAR A NUMERAÇÃO DAS SESSÕES DO PACOTE 👇
  let historicoPacotesIDs = [];
  let contadorSessoes = {};
  // Ordena do mais antigo pro mais novo para contar a sessão 1, 2, 3, 4 certinho
  let consultasCrescente = [...minhasConsultas].sort((a, b) => new Date(a.data + "T" + a.hora).getTime() - new Date(b.data + "T" + b.hora).getTime());

  consultasCrescente.forEach(c => {
    if (c.is_pacote) {
      let chavePacote = c.pacote_id || c.paciente_cpf;
      if (!historicoPacotesIDs.includes(chavePacote)) historicoPacotesIDs.push(chavePacote);

      if (!contadorSessoes[chavePacote]) contadorSessoes[chavePacote] = 0;
      contadorSessoes[chavePacote]++;

      let original = minhasConsultas.find(orig => orig.id === c.id);
      if (original) {
        original.sessaoNumeroCalculada = contadorSessoes[chavePacote];
      }
    }
  });
  // 👆 FIM DO CÁLCULO DO PACOTE 👆

  // SEPARAÇÃO EM ABAS
  let pendentes = minhasConsultas.filter(c => c.status_geral === 'agendada' && !c.is_pacote);
  let pacotes = minhasConsultas.filter(c => c.status_geral === 'agendada' && c.is_pacote);
  let realizadas = minhasConsultas.filter(c => c.status_geral === 'finalizada');
  let canceladas = minhasConsultas.filter(c => c.status_geral === 'cancelada' || c.status_geral === 'cancelada_reembolso');
  let perdidas = minhasConsultas.filter(c => c.status_geral === 'ausente');

  const respondidos = await idsRespondidosPaciente();

  const gerarCard = (consulta) => {
    const [ano, mes, dia] = consulta.data.split("-");
    const [h, m] = consulta.hora.split(":");
    const dataConsulta = new Date(ano, mes - 1, dia, parseInt(h), parseInt(m));

    let minFim = parseInt(m) + 50;
    let hFim = parseInt(h);
    if (minFim >= 60) { hFim += 1; minFim -= 60; }
    const horaFimStr = `${hFim.toString().padStart(2, '0')}:${minFim.toString().padStart(2, '0')}`;

    // 👇 NOVO: CRIA A TAG DO PACOTE SE A CONSULTA FOR DE PACOTE 👇
    let avisoPacoteHTML = "";
    if (consulta.is_pacote) {
      const numSessao = consulta.sessaoNumeroCalculada || 1;
      // Usando a mesma estrutura que funciona na tela do profissional
      avisoPacoteHTML = `<div class="consulta-pacote-badge" style="padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: 700; margin-bottom: 8px; display: inline-block;">📦 Sessão ${numSessao} de 4 (Pacote)</div>`;
    }
    // 👆 FIM DA TAG DO PACOTE 👆

    let classePassada = "";
    let botoesRender = "";

    const tempoConsulta = dataConsulta.getTime();
    const dezMinAntes = tempoConsulta - (10 * 60 * 1000);
    const tempoFim = tempoConsulta + (50 * 60 * 1000);
    const tempo24hAntes = tempoConsulta - (24 * 60 * 60 * 1000);

    let btnReagendar = "";
    let num_reagendamentos = consulta.num_reagendamentos || 0;

    if (agora.getTime() >= tempo24hAntes) {
      btnReagendar = `<button style="flex: 1; margin: 0; background-color: #999; color: white; border: none; border-radius: 6px; cursor: not-allowed; font-weight: 600; font-size: 13px; padding: 10px 5px;" disabled>🔄 Reagendar (Bloqueado)</button>`;
    } else if (num_reagendamentos >= 2) {
      btnReagendar = `<button style="flex: 1; margin: 0; background-color: #d9534f; color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: 600; font-size: 13px; padding: 10px 5px;" onclick="abrirModalReagendar( '${encodeURIComponent(consulta.profissional)}', '${encodeURIComponent(consulta.data)}', '${encodeURIComponent(consulta.hora)}')">🔄 Reagendar (Bloqueado)</button>`;
    } else {
      btnReagendar = `<button style="flex: 1; margin: 0; background-color: #0E5F73; color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: 600; font-size: 13px; padding: 10px 5px;" onclick="abrirModalReagendar( '${encodeURIComponent(consulta.profissional)}', '${encodeURIComponent(consulta.data)}', '${encodeURIComponent(consulta.hora)}')">🔄 Reagendar</button>`;
    }

    // Mapa rápido da 1ª sessão por pacote_id
    const primeiraSessaoPorPacote = {};
    minhasConsultas.forEach(c => {
      if (!c.is_pacote || !c.pacote_id) return;
      if (c.status_geral === "cancelada" || c.status_geral === "cancelada_reembolso" || c.status_geral === "cancelada_reembolsada") return;
      const atual = primeiraSessaoPorPacote[c.pacote_id];
      if (!atual || parseDataHoraConsultaMs(c) < parseDataHoraConsultaMs(atual)) {
        primeiraSessaoPorPacote[c.pacote_id] = c;
      }
    });

    let cancelarBloqueado = agora.getTime() >= tempo24hAntes;
    let tituloCancelar = "";

    if (consulta.is_pacote) {
      const pacoteId = consulta.pacote_id;
      const sessoesDoPacote = pacoteId
        ? minhasConsultas.filter(c => c.pacote_id === pacoteId)
        : [consulta];

      const jaIniciouOuConcluiu = sessoesDoPacote.some(c => {
        if (c.status_geral === "finalizada" || c.status_geral === "ausente") return true;
        const ms = parseDataHoraConsultaMs(c);
        return !Number.isNaN(ms) && agora.getTime() >= ms;
      });

      const primeira = pacoteId ? primeiraSessaoPorPacote[pacoteId] : consulta;
      const prazoPrimeira24h = primeira ? (parseDataHoraConsultaMs(primeira) - 24 * 60 * 60 * 1000) : tempo24hAntes;

      if (jaIniciouOuConcluiu || agora.getTime() >= prazoPrimeira24h || agora.getTime() >= tempo24hAntes) {
        cancelarBloqueado = true;
        tituloCancelar = "Cancelamento indisponível após o prazo de 24h da 1ª consulta ou início do pacote.";
      }
    }

    let btnCancelar = "";
    if (cancelarBloqueado) {
      btnCancelar = `<button style="flex: 1; margin: 0; background-color: #999; color: white; border: none; border-radius: 6px; cursor: not-allowed; font-weight: 600; font-size: 13px; padding: 10px 5px;" disabled title="${escaparHTML(tituloCancelar)}">❌ Cancelar (Bloqueado)</button>`;
    } else {
      btnCancelar = `<button class="btn-cancelar" style="flex: 1; margin: 0; font-size: 13px; padding: 10px 5px;" onclick="abrirModalCancelar('${consulta.id}', '${consulta.profissional}', '${consulta.data}', '${consulta.hora}', ${consulta.is_pacote}, ${consulta.sessaoNumeroCalculada || 0}, '${consulta.pacote_id || ''}')">❌ Cancelar</button>`;
    }

    let btnMeet = `<button class="btn-primary btn-disabled" style="flex: 1; margin: 0; font-size: 13px; padding: 10px 5px;" disabled title="O botão estará ativo 10 minutos antes do horário agendado.">Iniciar Consulta</button>`;

    if (consulta.status_geral === 'finalizada') {
      classePassada = "consulta-inativa consulta-finalizada";
      botoesRender = `<p style="color: #2E7D32; font-weight: bold; margin-top: 10px; text-decoration: none !important;">✅ Atendido</p>`;
    } else if (consulta.status_geral === 'ausente') {
      classePassada = "consulta-inativa consulta-ausente";
      botoesRender = `<p style="color: #d9534f; font-weight: bold; margin-top: 10px; text-decoration: none !important;">❌ Não compareceu</p>`;
    }
    // 👇 NOVO BLOCO ADICIONADO AQUI 👇
    else if (consulta.status_geral === 'cancelada' || consulta.status_geral === 'cancelada_reembolso') {
      classePassada = "consulta-inativa";
      botoesRender = `<p style="color: #d9534f; font-weight: bold; margin-top: 10px; text-decoration: none !important;">🛑 Cancelada</p>`;
    }
    // 👆 FIM DO NOVO BLOCO 👆
    else if (agora.getTime() >= tempoFim) {
      classePassada = "consulta-inativa consulta-esgotada";
      botoesRender = `<p style="color: #d9534f; font-weight: bold; margin-top: 10px; text-decoration: none !important;">Consulta Encerrada</p>`;
    } else {
      if (agora.getTime() >= dezMinAntes) {
        if (consulta.status_paciente === 'na_sala') {
          btnMeet = `<button class="btn-primary" style="flex: 1; margin: 0; background: #2E7D32; font-size: 13px; padding: 10px 5px;" onclick="entrarNaChamada('${escaparHTML(consulta.profissional)}', '${escaparHTML(consulta.data)}', '${escaparHTML(consulta.hora)}')">Retornar à Chamada</button>`;
        } else {
          btnMeet = `<button class="btn-primary" style="flex: 1; margin: 0; font-size: 13px; padding: 10px 5px;" onclick="entrarNaChamada('${consulta.profissional}', '${consulta.data}', '${consulta.hora}')">Iniciar Consulta</button>`;
        }
      }
      let blocoQuestionario = "";
      if (ehConsultaNutricao(consulta)) {
        if (respondidos.has(String(consulta.id))) {
          blocoQuestionario = `<span class="pc-selo pc-ok">Questionário enviado</span>`;
        } else {
          blocoQuestionario = `<span class="pc-selo pc-pendente">Questionário pendente</span>
            <button type="button" class="btn-primary" style="width: 100%; margin-top: 8px;" onclick="abrirFormularioPreConsulta('${escaparHTML(String(consulta.id))}')">Responder questionário</button>`;
          btnMeet = `<button class="btn-primary btn-disabled" style="flex: 1; margin: 0; font-size: 13px; padding: 10px 5px;" disabled title="Envie o questionário de pré-consulta para liberar.">Iniciar Consulta</button>`;
        }
      }
      botoesRender = `${blocoQuestionario}<div style="display: flex; gap: 8px; margin-top: 15px; width: 100%;">${btnReagendar}${btnCancelar}${btnMeet}</div>`;
    }

    // 👇 AQUI FOI ADICIONADO O avisoPacoteHTML DENTRO DO CARD 👇
    return `
      <div class="consulta-card ${classePassada}">
          ${avisoPacoteHTML}
          <h3>${escaparHTML(consulta.profissional)}</h3>
          <p>📅 <strong>Data:</strong> ${dia}/${mes}/${ano}</p>
          <p>⏰ <strong>Horário:</strong> ${consulta.hora} às ${horaFimStr}</p>
          ${botoesRender}
      </div>
    `;
  };

  const renderAba = (lista) => {
    if (lista.length === 0) return `<p style="grid-column: 1 / -1; color: #777; text-align: center; padding: 20px;">Nenhuma consulta nesta categoria.</p>`;
    let html = '<div class="consultas-grid" style="grid-column: 1 / -1;">';
    lista.forEach(c => { html += gerarCard(c); });
    html += '</div>';
    return html;
  };

  const menuAbas = `
    <div style="grid-column: 1 / -1; display: flex; overflow-x: auto; gap: 15px; border-bottom: 2px solid #ddd; padding-bottom: 0px; margin-bottom: 25px; scrollbar-width: thin;">
        <button id="btn-tabPacPendentes" class="btn-aba-pac" onclick="mudarAbaConsultasPac('tabPacPendentes')" style="background: none; border: none; padding: 10px 5px; font-size: 14px; cursor: pointer; white-space: nowrap; border-bottom: 3px solid #0F766E; color: #0F766E; font-weight: bold;">📅 Individuais Pendentes</button>
        <button id="btn-tabPacPacotes" class="btn-aba-pac" onclick="mudarAbaConsultasPac('tabPacPacotes')" style="background: none; border: none; padding: 10px 5px; font-size: 14px; cursor: pointer; white-space: nowrap; color: #777;">📦 Pacotes Pendentes</button>
        <button id="btn-tabPacRealizadas" class="btn-aba-pac" onclick="mudarAbaConsultasPac('tabPacRealizadas')" style="background: none; border: none; padding: 10px 5px; font-size: 14px; cursor: pointer; white-space: nowrap; color: #777;">✅ Realizadas</button>
        <button id="btn-tabPacCanceladas" class="btn-aba-pac" onclick="mudarAbaConsultasPac('tabPacCanceladas')" style="background: none; border: none; padding: 10px 5px; font-size: 14px; cursor: pointer; white-space: nowrap; color: #777;">❌ Canceladas</button>
        <button id="btn-tabPacPerdidas" class="btn-aba-pac" onclick="mudarAbaConsultasPac('tabPacPerdidas')" style="background: none; border: none; padding: 10px 5px; font-size: 14px; cursor: pointer; white-space: nowrap; color: #777;">⚠️ Perdidas</button>
    </div>
  `;

  mural.innerHTML = menuAbas + `
    <div id="tabPacPendentes" class="tab-content-pac" style="display: block; grid-column: 1 / -1;">${renderAba(pendentes)}</div>
    <div id="tabPacPacotes" class="tab-content-pac" style="display: none; grid-column: 1 / -1;">${renderAba(pacotes)}</div>
    <div id="tabPacRealizadas" class="tab-content-pac" style="display: none; grid-column: 1 / -1;">${renderAba(realizadas)}</div>
    <div id="tabPacCanceladas" class="tab-content-pac" style="display: none; grid-column: 1 / -1;">${renderAba(canceladas)}</div>
    <div id="tabPacPerdidas" class="tab-content-pac" style="display: none; grid-column: 1 / -1;">${renderAba(perdidas)}</div>
  `;

  window.mudarAbaConsultasPac = function (abaId) {
    document.querySelectorAll(".tab-content-pac").forEach(tab => tab.style.display = "none");
    document.querySelectorAll(".btn-aba-pac").forEach(btn => {
      btn.style.borderBottom = "none";
      btn.style.color = "#777";
      btn.style.fontWeight = "normal";
    });

    const aba = document.getElementById(abaId);
    if (aba) aba.style.display = "block";

    const botao = document.getElementById("btn-" + abaId);
    if (botao) {
      botao.style.borderBottom = "3px solid #0F766E";
      botao.style.color = "#0F766E";
      botao.style.fontWeight = "bold";
    }
  };
};

window.carregarMinhasConsultas = async function () {
  await window.atualizarDashboardPaciente();
};

/* =====================================================
   🧑‍⚕️ DASHBOARD DO PROFISSIONAL (BACKEND OTIMIZADO)
===================================================== */

window.abaProfissionalAtual = localStorage.getItem("abaProfissionalAtual") || "tabProfPendentes";

window.atualizarDashboardProfissional = async function () {
  const profLogado = getProfissionalLogado();
  const mural = document.getElementById("listaConsultasProf");

  if (!profLogado || !mural) return;

  // 👇 OTIMIZAÇÃO: Busca apenas as consultas deste profissional específico no Supabase
  const { data: agendamentosRaw, error } = await supabaseClient
    .from("consultas")
    .select("*")
    .eq("profissional", profLogado.nome);

  if (error) {
    console.error("Erro ao buscar consultas do profissional:", error);
    mural.innerHTML = `<p style="grid-column: 1 / -1; color: #d9534f; text-align: center; padding: 20px;">Erro ao carregar dados do servidor.</p>`;
    return;
  }

  mural.innerHTML = "";

  if (!agendamentosRaw || agendamentosRaw.length === 0) {
    mural.innerHTML = `<p style="grid-column: 1 / -1; color: #555; text-align: center; padding: 20px;">Você não tem consultas.</p>`;
    return;
  }

  let minhasConsultas = agendamentosRaw;
  const agora = new Date();

  // 1. AUTO-LIMPEZA VISUAL E AUTOMÁTICA (Atualizado)
  minhasConsultas.forEach(c => {
    if (c.status_geral === 'agendada') {
      const [ano, mes, dia] = c.data.split("-");
      const [h, m] = c.hora.split(":");
      // 90 minutos = Tempo limite máximo para o sistema considerar a consulta "vencida"
      const limiteTolerancia = new Date(ano, mes - 1, dia, parseInt(h), parseInt(m)).getTime() + (90 * 60 * 1000);

      if (agora.getTime() >= limiteTolerancia) {
        if (c.status_profissional === 'na_sala') {
          // O médico entrou na sala, mas esqueceu de clicar em "Finalizar"
          c.status_geral = 'finalizada';
          // Salva no banco de dados silenciosamente para arrumar a aba
          supabaseClient.from("consultas").update({ status_geral: "finalizada" }).eq("id", c.id).then();
        } else {
          // O médico nunca entrou na sala
          c.status_geral = 'ausente';
          supabaseClient.from("consultas").update({ status_geral: "ausente" }).eq("id", c.id).then();
        }
      }
    }
  });

  // 2. ORDENAÇÃO E SEPARAÇÃO EM ABAS
  const ordenarFuturas = (lista) => {
    return lista.sort((a, b) => new Date(a.data + "T" + a.hora.substring(0, 5)).getTime() - new Date(b.data + "T" + b.hora.substring(0, 5)).getTime());
  };
  const ordenarPassadas = (lista) => {
    return lista.sort((a, b) => new Date(b.data + "T" + b.hora.substring(0, 5)).getTime() - new Date(a.data + "T" + a.hora.substring(0, 5)).getTime());
  };

  let pendentes = ordenarFuturas(minhasConsultas.filter(c => c.status_geral === 'agendada'));
  let realizadas = ordenarPassadas(minhasConsultas.filter(c => c.status_geral === 'finalizada'));
  let canceladas = ordenarPassadas(minhasConsultas.filter(c => c.status_geral === 'cancelada' || c.status_geral === 'cancelada_reembolso'));
  let ausentes = ordenarPassadas(minhasConsultas.filter(c => c.status_geral === 'ausente'));

  // 3. IDENTIFICAÇÃO GLOBAL DOS PACOTES E NUMERAÇÃO CRONOLÓGICA
  let historicoPacotesIDs = [];
  let contadorSessoes = {};

  // 👇 Ordena no tempo (do mais antigo pro mais novo) antes de contar
  let consultasCrescente = [...minhasConsultas].sort((a, b) => new Date(a.data + "T" + a.hora).getTime() - new Date(b.data + "T" + b.hora).getTime());

  consultasCrescente.forEach(c => {
    if (c.is_pacote) {
      let chavePacote = c.pacote_id || c.paciente_cpf;
      if (!historicoPacotesIDs.includes(chavePacote)) historicoPacotesIDs.push(chavePacote);

      if (!contadorSessoes[chavePacote]) contadorSessoes[chavePacote] = 0;
      contadorSessoes[chavePacote]++;

      let original = minhasConsultas.find(orig => orig.id === c.id);
      if (original) {
        original.pacoteIndexGlobal = historicoPacotesIDs.indexOf(chavePacote) + 1;
        original.sessaoNumeroCalculada = contadorSessoes[chavePacote];
      }
    }
  });

  // 👇 OTIMIZAÇÃO: Busca rápida de usuários para cruzar com as consultas (Isso pode virar um JOIN SQL no futuro)
  const { data: usuarios } = await supabaseClient.from("pacientes").select("cpf, nome");

  // 4. FUNÇÃO DE RENDERIZAR O CARTÃO
  const respondidos = await idsRespondidosProfissional();

  const gerarHTMLCartaoProf = (c) => {
    const [ano, mes, dia] = c.data.split("-");
    const [h, m] = c.hora.split(":");
    const tempoConsulta = new Date(ano, mes - 1, dia, parseInt(h), parseInt(m)).getTime();
    const inicioLiberado = tempoConsulta - (10 * 60 * 1000);
    const tempoParaPoderFinalizar = tempoConsulta + (30 * 60 * 1000);
    const tempoFimComTolerancia = tempoConsulta + (90 * 60 * 1000);

    let minFim = parseInt(m) + 50;
    let hFim = parseInt(h);
    if (minFim >= 60) { hFim += 1; minFim -= 60; }
    const horaFimStr = `${hFim.toString().padStart(2, '0')}:${minFim.toString().padStart(2, '0')}`;

    let avisoPacoteHTML = "";
    if (c.is_pacote) {
      const numSessao = c.sessaoNumeroCalculada || 1;
      avisoPacoteHTML = `<div class="consulta-pacote-badge" style="padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: 700; margin-bottom: 8px; display: inline-block;">📦 Sessão ${numSessao} de 4 (Pacote)</div>`;
    }

    let btnProf = "";
    let classePassada = "";

    if (c.status_geral === 'finalizada') {
      classePassada = "consulta-inativa consulta-finalizada";
      btnProf = `<p style="color: #2E7D32; font-weight: bold; margin-top: 10px;">✅ Consulta Finalizada</p>`;
    } else if (c.status_geral === 'ausente') {
      classePassada = "consulta-inativa consulta-ausente";
      btnProf = `<p style="color: #d9534f; font-weight: bold; margin-top: 10px;">❌ Não compareceu</p>`;
    } else if (c.status_geral === 'cancelada' || c.status_geral === 'cancelada_reembolso') {
      classePassada = "consulta-inativa";
      btnProf = `<p style="color: #d9534f; font-weight: bold; margin-top: 10px;">🛑 Cancelada</p>`;
    } else if (agora.getTime() >= tempoFimComTolerancia) {
      classePassada = "consulta-inativa consulta-esgotada";
      btnProf = `<p style="color: #888; font-weight: bold; margin-top: 10px;">Tempo Esgotado</p>`;
    } else {
      if (agora.getTime() < inicioLiberado) {
        btnProf = `<button style="width: 100%; margin-top: 15px; padding: 10px; background: #999; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: not-allowed;" disabled>Aguardando horário...</button>`;
      } else {
        if (c.status_profissional === 'na_sala') {
          btnProf = `<button style="width: 100%; margin-top: 15px; padding: 10px; background: #2E7D32; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: pointer;" onclick="entrarNaChamadaProfissional('${c.profissional}', '${c.data}', '${c.hora}')">Retornar à Chamada</button>`;
          if (agora.getTime() >= tempoParaPoderFinalizar) {
            btnProf += `<button style="width: 100%; margin-top: 10px; padding: 10px; background: #28a745; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: pointer;" onclick="finalizarConsulta('${c.profissional}', '${c.data}', '${c.hora}')">Finalizar Consulta</button>`;
          } else {
            btnProf += `<button style="width: 100%; margin-top: 10px; padding: 10px; background: #888; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: not-allowed;" disabled title="Só é possível finalizar a consulta após 30 minutos do início da sessão.">Finalizar Bloqueado</button>`;
          }
        } else {
          btnProf = `<button style="width: 100%; margin-top: 15px; padding: 10px; background: #0F766E; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: pointer;" onclick="entrarNaChamadaProfissional('${c.profissional}', '${c.data}', '${c.hora}')">Iniciar Consulta</button>`;
        }
      }
    }

    let cpfConsultaLimpo = String(c.paciente_cpf || "").replace(/\D/g, "");
    let pacienteEncontrado = usuarios ? usuarios.find(u => String(u.cpf || "").replace(/\D/g, "") === cpfConsultaLimpo) : null;
    let nomeDoPaciente = pacienteEncontrado ? pacienteEncontrado.nome : "Paciente não identificado";

    // Só em consultas de Nutrição que ainda vão acontecer
    let botaoQuestionario = "";
    const encerrada = ["finalizada", "ausente", "cancelada", "cancelada_reembolso"].includes(c.status_geral)
      || agora.getTime() >= tempoFimComTolerancia;
    if (ehConsultaNutricao(c) && !encerrada) {
      if (respondidos.has(String(c.id))) {
        botaoQuestionario = `<span class="pc-selo pc-ok">Questionário respondido</span>
          <button type="button" class="pc-ver" data-nome="${escaparHTML(nomeDoPaciente)}" onclick="verQuestionarioProfissional('${escaparHTML(String(c.id))}', this.dataset.nome)">Ver questionário de pré-consulta</button>`;
      } else {
        botaoQuestionario = `<span class="pc-selo pc-pendente">Questionário pendente</span>`;
        btnProf = `<button style="width: 100%; margin-top: 15px; padding: 10px; background: #999; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: not-allowed;" disabled>Aguardando questionário...</button>`;
      }
    }

    return `
      <div class="consulta-card ${classePassada}">
          ${avisoPacoteHTML}
          <h3>👤 ${escaparHTML(nomeDoPaciente)}</h3>
          <p>📅 <strong>Data:</strong> ${dia}/${mes}/${ano}</p>
          <p>⏰ <strong>Horário:</strong> ${c.hora} às ${horaFimStr}</p>
          
          ${btnProf}
          
          <button class="btn-primary" style="width: 100%; margin-top: 10px;" onclick="abrirProntuario('${c.paciente_cpf}', '${escaparHTML(nomeDoPaciente)}')">📝 Prontuário</button>
          ${botaoQuestionario}
      </div>
    `;
  };

  const renderAba = (lista) => {
    if (lista.length === 0) return `<p style="grid-column: 1 / -1; color: #777; text-align: center; padding: 20px;">Nenhuma consulta nesta categoria.</p>`;
    let html = '<div class="consultas-grid" style="grid-column: 1 / -1;">';
    lista.forEach(c => { html += gerarHTMLCartaoProf(c); });
    html += '</div>';
    return html;
  };

  let menuAbas = `
    <div style="grid-column: 1 / -1; display: flex; overflow-x: auto; gap: 15px; border-bottom: 2px solid #ddd; padding-bottom: 0px; margin-bottom: 25px; scrollbar-width: thin;">
        <button id="btn-tabProfPendentes" class="btn-aba-prof" onclick="mudarAbaConsultasProf('tabProfPendentes')" style="background: none; border: none; padding: 10px 5px; font-size: 14px; cursor: pointer; white-space: nowrap; border-bottom: 3px solid #0F766E; color: #0F766E; font-weight: bold;">📅 Agendadas</button>
        <button id="btn-tabProfRealizadas" class="btn-aba-prof" onclick="mudarAbaConsultasProf('tabProfRealizadas')" style="background: none; border: none; padding: 10px 5px; font-size: 14px; cursor: pointer; white-space: nowrap; color: #777;">✅ Concluídas</button>
        <button id="btn-tabProfCanceladas" class="btn-aba-prof" onclick="mudarAbaConsultasProf('tabProfCanceladas')" style="background: none; border: none; padding: 10px 5px; font-size: 14px; cursor: pointer; white-space: nowrap; color: #777;">🛑 Canceladas</button>
        <button id="btn-tabProfAusentes" class="btn-aba-prof" onclick="mudarAbaConsultasProf('tabProfAusentes')" style="background: none; border: none; padding: 10px 5px; font-size: 14px; cursor: pointer; white-space: nowrap; color: #777;">⚠️ Ausências</button>
    </div>
  `;

  mural.innerHTML = menuAbas + `
    <div id="tabProfPendentes" class="tab-content-prof" style="display: block; grid-column: 1 / -1;">
        ${renderAba(pendentes)}
    </div>
    <div id="tabProfRealizadas" class="tab-content-prof" style="display: none; grid-column: 1 / -1;">
        ${renderAba(realizadas)}
    </div>
    <div id="tabProfCanceladas" class="tab-content-prof" style="display: none; grid-column: 1 / -1;">
        ${renderAba(canceladas)}
    </div>
    <div id="tabProfAusentes" class="tab-content-prof" style="display: none; grid-column: 1 / -1;">
        ${renderAba(ausentes)}
    </div>
  `;

  const abaSalva = window.abaProfissionalAtual;
  if (!abaSalva) {
    window.abaProfissionalAtual =
      "tabProfPendentes";
  }

  window.mudarAbaConsultasProf = function (abaId) {

    window.abaProfissionalAtual = abaId;

    localStorage.setItem(
      "abaProfissionalAtual",
      abaId
    );

    document.querySelectorAll(".tab-content-prof")
      .forEach(tab => {
        tab.style.display = "none";
      });

    document.querySelectorAll(".btn-aba-prof")
      .forEach(btn => {
        btn.style.borderBottom = "none";
        btn.style.color = "#777";
        btn.style.fontWeight = "normal";
      });

    const aba =
      document.getElementById(abaId);

    if (aba) {
      aba.style.display = "block";
    }

    const botao =
      document.getElementById("btn-" + abaId);

    if (botao) {
      botao.style.borderBottom =
        "3px solid #0F766E";

      botao.style.color = "#0F766E";

      botao.style.fontWeight = "bold";
    }
  };

  document.querySelectorAll(".tab-content-prof").forEach(tab => {
    tab.style.display = "none";
  });

  document.querySelectorAll(".btn-aba-prof").forEach(btn => {
    btn.style.borderBottom = "none";
    btn.style.color = "#777";
    btn.style.fontWeight = "normal";
  });

  const abaAtiva = document.getElementById(abaSalva);
  if (abaAtiva) {
    abaAtiva.style.display = "block";
  }

  const botaoAtivo = document.getElementById("btn-" + abaSalva);
  if (botaoAtivo) {
    botaoAtivo.style.borderBottom = "3px solid #0F766E";
    botaoAtivo.style.color = "#0F766E";
    botaoAtivo.style.fontWeight = "bold";
  }
};

/* =====================================================
   🔹 CONTROLE DE PÁGINAS E SESSÃO (Ao carregar o HTML)
===================================================== */
document.addEventListener("DOMContentLoaded", async function () {

  const authSection = document.getElementById("secaoAutenticacao");
  const dashboardSection = document.getElementById("dashboardSection");
  const authProfSection = document.getElementById("secaoAutenticacaoProf");
  const dashboardProfSection = document.getElementById("dashboardProfSection");

  // 👇 OTIMIZAÇÃO: Usa as funções seguras do Bloco 1 👇
  const usuarioLogado = await getUsuarioLogado();
  const profLogado = getProfissionalLogado();

  // --- LÓGICA DA ÁREA DO PACIENTE ---
  if (window.location.pathname.includes("area-paciente")) {
    if (profLogado) {
      if (authSection) {
        authSection.innerHTML = `
          <div class="auth-container">
            <div class="auth-card active" style="text-align: center; max-width: 400px; padding: 40px;">
              <h2 style="color: #d9534f; margin-bottom: 15px;">Acesso Negado</h2>
              <p style="color: #555; margin-bottom: 20px; font-weight: 600;">Esta página é exclusiva para pacientes cadastrados.</p>
              <button class="btn-primary btn-full" onclick="window.location.href='area-profissional.html'">Ir para minha área de Profissional</button>
              <button class="btn-secondary btn-full" style="margin-top: 10px; background: #888;" onclick="sairDaContaProf()">Sair da conta atual</button>
            </div>
          </div>
        `;
        authSection.style.display = "flex";
      }
      if (dashboardSection) dashboardSection.classList.add("hidden");
      return;
    }

    if (usuarioLogado) {
      if (authSection) authSection.style.display = "none";
      if (dashboardSection) dashboardSection.classList.remove("hidden");

      if (document.getElementById("nomePacienteDashboard")) document.getElementById("nomePacienteDashboard").innerText = `Olá, ${formatarNome(usuarioLogado.nome)}!`;
      if (document.getElementById("nomeSidebar")) document.getElementById("nomeSidebar").innerText = usuarioLogado.nome.toUpperCase();
      if (document.getElementById("fotoPerfilSidebar") && usuarioLogado.foto_perfil_url) {
        document.getElementById("fotoPerfilSidebar").src = usuarioLogado.foto_perfil_url;
      }

      if (window.atualizarDashboardPaciente) window.atualizarDashboardPaciente();
      if (window.atualizarContadorPacote) window.atualizarContadorPacote();
    } else {
      if (authSection) authSection.style.display = "block"; // 👈 Mude de "flex" para "block"
      if (dashboardSection) dashboardSection.classList.add("hidden");
    }
  }

  // --- LÓGICA DA ÁREA DO PROFISSIONAL ---
  if (window.location.pathname.includes("area-profissional")) {
    // Quem é paciente e profissional com o mesmo e-mail não pode ser bloqueado aqui
    if (usuarioLogado && !profLogado) {
      if (authProfSection) {
        authProfSection.innerHTML = `
          <div class="auth-container">
            <div class="auth-card active" style="text-align: center; max-width: 400px; padding: 40px;">
              <h2 style="color: #d9534f; margin-bottom: 15px;">Acesso Negado</h2>
              <p style="color: #555; margin-bottom: 20px; font-weight: 600;">Esta página é exclusiva para profissionais cadastrados.</p>
              <button class="btn-primary btn-full" onclick="window.location.href='area-paciente.html'">Ir para minha área de Paciente</button>
              <button class="btn-secondary btn-full" style="margin-top: 10px; background: #888;" onclick="sairDaConta()">Sair da conta atual</button>
            </div>
          </div>
        `;
        authProfSection.classList.remove("hidden");
      }
      if (dashboardProfSection) dashboardProfSection.classList.add("hidden");
      return;
    }

    if (profLogado) {
      if (authProfSection) authProfSection.classList.add("hidden");
      if (dashboardProfSection) dashboardProfSection.classList.remove("hidden");

      if (document.getElementById("nomeProfDashboard")) document.getElementById("nomeProfDashboard").innerText = `Olá, ${profLogado.nome}!`;
      if (document.getElementById("nomeSidebarProf")) document.getElementById("nomeSidebarProf").innerText = profLogado.nome.toUpperCase();

      if (window.atualizarDashboardProfissional) window.atualizarDashboardProfissional();
    } else {
      if (authProfSection) authProfSection.classList.remove("hidden");
      if (dashboardProfSection) dashboardProfSection.classList.add("hidden");
    }
  }

  // --- LOGIN DO PACIENTE (SUPABASE AUTH) ---
  const loginForm = document.getElementById("loginForm");

  if (loginForm) {
    loginForm.addEventListener("submit", async function (e) {
      e.preventDefault();

      const cpf = document.getElementById("cpfLogin").value.replace(/\D/g, "");
      const senha = document.getElementById("senhaLogin").value;

      try {
        // 1. Busca o e-mail do paciente pelo CPF
        const { data: paciente, error: pacienteError } = await supabaseClient
          .from('pacientes')
          .select('auth_id')
          .eq('cpf', cpf)
          .maybeSingle();

        if (pacienteError || !paciente) {
          alert("Paciente não encontrado.");
          return;
        }

        // 2. Realiza o login seguro via Supabase Auth
        const { data: login, error } = await supabaseClient.auth.signInWithPassword({
          email: `paciente-${cpf}@${DOMINIO_LOGIN}`,
          password: senha
        });

        if (error) {
          alert("Senha incorreta.");
          return;
        }

        // O acesso precisa pertencer ao paciente deste CPF
        if (login.user.id !== paciente.auth_id) {
          await supabaseClient.auth.signOut();
          alert("Há um problema no vínculo deste cadastro. Fale com o suporte: contato@portalintegrasaude.com.br");
          return;
        }

        localStorage.removeItem("profissionalLogado");
        window.location.reload();

      } catch (err) {
        console.error("Erro ao realizar login.", err);
        alert("Erro ao realizar login.");
      }
    }
    );
  }

  // --- LOGIN DO PROFISSIONAL (BACKEND) ---
  const formLoginProf = document.getElementById("formLoginProf");
  if (formLoginProf) {
    formLoginProf.addEventListener("submit", async function (event) {
      event.preventDefault();
      const registro = document.getElementById("registroProfLogin").value.trim();
      const senha = document.getElementById("senhaProfLogin").value;

      // 1) Descobre o cadastro a partir do registro
      const { data: cadastro } = await supabaseClient
        .from("profissionais")
        .select("id")
        .eq("registro", registro)
        .maybeSingle();

      if (!cadastro) return alert("Registro ou senha incorretos.");

      // 2) Conta de acesso exclusiva do perfil profissional
      const { data: login, error } = await supabaseClient.auth.signInWithPassword({
        email: `prof-${cadastro.id}@${DOMINIO_LOGIN}`,
        password: senha
      });

      if (error) return alert("Registro ou senha incorretos.");

      // 3) Carrega o perfil vinculado a essa conta
      const { data: profEncontrado } = await supabaseClient
        .from("profissionais")
        .select("*")
        .eq("registro", registro)
        .eq("auth_id", login.user.id)
        .maybeSingle();

      if (!profEncontrado) {
        await supabaseClient.auth.signOut();
        return alert("Conta ainda não vinculada. Fale com o suporte.");
      }

      localStorage.setItem("profissionalLogado", JSON.stringify(profEncontrado));
      window.location.reload();
    });
  }

  /* =====================================================
   🔹 VITRINE DE PROFISSIONAIS (GLOBAL)
===================================================== */
  function criarTurnosHTML(turnos) {
    const icone = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
    const nomes = { manha: "Manhã", tarde: "Tarde", noite: "Noite" };
    let html = `<div class="pf-turnos">`;
    (turnos || []).forEach(turno => {
      if (nomes[turno]) html += `<span class="pf-turno">${icone} ${nomes[turno]}</span>`;
    });
    html += `</div>`;
    return html;
  }

  window.carregarProfissionais = async function (especialidade = "psicologia") {
    const container = document.getElementById("profissionaisContainer");
    if (!container) return;

    container.innerHTML = `<p style="grid-column: 1 / -1; color: #555; padding: 20px;">Carregando profissionais...</p>`;

    try {
      const profissionais = await buscarProfissionais();
      container.innerHTML = "";

      const busca = String(especialidade || "psicologia").toLowerCase();

      const filtrados = (profissionais || []).filter(p => {
        if (!p.especialidade) return false;
        const esp = p.especialidade.toLowerCase();
        if (busca === "psicologia" || busca.includes("psic")) return esp.includes("psic");
        if (busca === "nutricao" || busca === "nutrição" || busca.includes("nutri")) return esp.includes("nutri");
        if (busca === "fono" || busca.includes("fono")) return esp.includes("fono");
        return esp === busca;
      });

      const urlParams = new URLSearchParams(window.location.search);
      const is_pacote = urlParams.get("tipo") === "pacote";

      if (filtrados.length > 0) {
        let cardsHtml = "";

        filtrados.forEach(prof => {
          const nomeExibido = prof.nome || "Profissional";
          const descricao = prof.miniBio || "Profissional de excelência cadastrado na Integra Saúde.";
          const turnos = (prof.agenda && prof.agenda.turnos) ? prof.agenda.turnos : ["manha", "tarde", "noite"];
          const ehNutricao = (prof.especialidade || "").toLowerCase().includes("nutri");

          const fotoHtml = prof.imagem_url
            ? `<img class="pf-card-foto" src="${escaparHTML(prof.imagem_url)}" alt="${escaparHTML(nomeExibido)}">`
            : `<div class="pf-card-foto pf-card-foto--vazia"><img src="img/logo-integra.png" alt=""></div>`;

          let htmlPacote = "";
          if (is_pacote && ehNutricao) {
            htmlPacote = `<p class="pf-pacote pf-pacote--off">🚫 Indisponível para Pacotes</p>`;
          }

          let botaoAgendarHtml = `<a href="javascript:void(0)" class="pf-btn" onclick="abrirAgenda('${escaparHTML(nomeExibido).replace(/'/g, "\\'")}')">Agendar Consulta <span aria-hidden="true">›</span></a>`;
          if (is_pacote && ehNutricao) {
            botaoAgendarHtml = `<a href="javascript:void(0)" class="pf-btn pf-btn--off" onclick="alert('Pacotes promocionais são válidos apenas para Psicologia e Fonoaudiologia.')">Indisponível</a>`;
          }

          const bio2Html = prof.miniBio2
            ? `<p class="pf-desc pf-desc2">${escaparHTML(prof.miniBio2)}</p>`
            : "";

          cardsHtml += `
          <div class="pf-card">
            <div class="pf-card-topo">
              ${fotoHtml}
              <div class="pf-card-info">
                <h3>${escaparHTML(nomeExibido)}</h3>
                <p class="pf-esp">${escaparHTML(prof.especialidade)}</p>
                ${prof.registro ? `<p class="pf-registro">${escaparHTML(prof.registro)}</p>` : ""}
                <p class="pf-desc">${escaparHTML(descricao)}</p>
              </div>
            </div>
            ${bio2Html}
            <div class="pf-card-rodape">
              ${htmlPacote}
              ${criarTurnosHTML(turnos)}
              ${botaoAgendarHtml}
            </div>
          </div>
        `;
        });

        container.innerHTML = cardsHtml;
      } else {
        container.innerHTML = `<p style="grid-column: 1 / -1; color: #555; padding: 20px;">Nenhum profissional de <strong>${escaparHTML(especialidade)}</strong> cadastrado no momento.</p>`;
      }
    } catch (err) {
      console.error("Erro ao carregar vitrine de profissionais:", err);
      container.innerHTML = `<p style="grid-column: 1 / -1; color: #d9534f; padding: 20px;">Não foi possível carregar os profissionais no momento.</p>`;
    }
  };

  window.mostrarEspecialidade = async function (especialidade = "psicologia", botaoClicado = null) {
    const abas = document.querySelectorAll(".pf-tab");
    abas.forEach(btn => btn.classList.remove("ativo"));

    const busca = String(especialidade || "psicologia").toLowerCase();

    if (botaoClicado) {
      botaoClicado.classList.add("ativo");
    } else {
      abas.forEach(btn => {
        const texto = btn.innerText.toLowerCase();
        if ((busca === "psicologia" || busca.includes("psic")) && texto.includes("psic")) btn.classList.add("ativo");
        if ((busca === "nutricao" || busca === "nutrição" || busca.includes("nutri")) && texto.includes("nutri")) btn.classList.add("ativo");
        if ((busca === "fono" || busca.includes("fono")) && texto.includes("fono")) btn.classList.add("ativo");
      });
    }

    await window.carregarProfissionais(especialidade);
  };

  // Inicialização automática ao abrir a página de profissionais
  document.addEventListener("DOMContentLoaded", function () {
    if (window.location.pathname.includes("profissionais") || document.getElementById("profissionaisContainer")) {
      const urlParams = new URLSearchParams(window.location.search);
      const espDaUrl = urlParams.get("esp");
      window.mostrarEspecialidade(espDaUrl || "psicologia");
    }
  });

  /* =====================================================
     🔹 FUNÇÕES DE RECUPERAÇÃO DE SENHA (SUPABASE AUTH)
  ===================================================== */
  const recuperarForm = document.getElementById("recuperarForm");
  if (recuperarForm) {
    recuperarForm.addEventListener("submit", async function (e) {
      e.preventDefault();
      const cpf = document.getElementById("cpfRecuperar").value.replace(/\D/g, "");

      try {
        const { data: r, error } = await supabaseClient.functions.invoke('recuperar-senha', {
          body: { perfil: 'paciente', identificador: cpf }
        });

        if (error || r?.erro) {
          alert(r?.erro || "Erro ao enviar e-mail de recuperação.");
          return;
        }

        const popupMsg = document.getElementById("popupMensagem");
        const popupSenha = document.getElementById("popupSenha");
        if (popupMsg) popupMsg.innerHTML = `Olá, ${formatarNome(r.nome)}!<br><br>Enviamos um link de redefinição de senha para o seu e-mail cadastrado:<br><strong style="font-size:16px; color:#0e5f73;">${r.email}</strong>`;
        if (popupSenha) popupSenha.classList.add("active");

      } catch (err) {
        console.error("Erro no fluxo de recuperação:", err);
        alert("Ocorreu um erro inesperado.");
      }
    });
  }
}); // <-- Fim do EventListener "DOMContentLoaded" que começou no Bloco 3

/* =====================================================
   🔹 FUNÇÕES DE AÇÕES DA TELA (MODAIS)
===================================================== */
window.fecharPopup = function () {
  const popup = document.getElementById("popupSenha");
  if (popup) popup.classList.remove("active");
}

window.mostrarTipoConta = function () {
  document.querySelectorAll('.auth-card').forEach(card => card.classList.remove('active'));
  const tipoConta = document.getElementById("tipoContaCard");
  if (tipoConta) tipoConta.classList.add("active");
}

window.mostrarCadastroPaciente = function () {
  document.querySelectorAll('.auth-card').forEach(card => card.classList.remove('active'));
  const cadPaciente = document.getElementById("cadastroCard");
  if (cadPaciente) cadPaciente.classList.add("active");
}

window.mostrarCadastroProfissional = function () {
  document.querySelectorAll('.auth-card').forEach(card => card.classList.remove('active'));
  const cadProf = document.getElementById("cadastroProfCard");
  if (cadProf) cadProf.classList.add("active");
}

window.mostrarLogin = function () {
  document.querySelectorAll('.auth-card').forEach(card => card.classList.remove('active'));
  const log = document.getElementById("loginCard");
  if (log) log.classList.add("active");
}

window.mostrarRecuperar = function () {
  document.querySelectorAll('.auth-card').forEach(card => card.classList.remove('active'));
  const rec = document.getElementById("recuperarCard");
  if (rec) rec.classList.add("active");
}

window.toggleSenha = function (idCampo, botao) {
  const campo = document.getElementById(idCampo);
  if (!campo) return;
  const svg = botao.querySelector("svg");

  if (campo.type === "password") {
    campo.type = "text";
    if (svg) svg.innerHTML = `<path d="M3 3l18 18M10.58 10.58A2 2 0 0 0 12 14a2 2 0 0 0 1.42-3.42M9.88 5.08A10.94 10.94 0 0 1 12 5c7 0 10 7 10 7a18.8 18.8 0 0 1-4.2 5.29M6.53 6.53A18.92 18.92 0 0 0 2 12s3 7 10 7a10.94 10.94 0 0 0 2.92-.39"/>`;
  } else {
    campo.type = "password";
    if (svg) svg.innerHTML = `<path d="M12 5C5 5 2 12 2 12s3 7 10 7 10-7 10-7-3-7-10-7Zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8Z"/>`;
  }
}

/* =====================================================
   🔹 MOTOR DE RESERVA TEMPORÁRIA (EXPIRA EM 1 MINUTO)
===================================================== */
// Rascunho de pacote (sessões 1-3 sem pagamento) precisa viver mais que a reserva avulsa de 1 min
window.TEMPO_RASCUNHO_PACOTE_MS = 60 * 1000;
window.obterConsultasAtivasDoDia = async function (profissionalNome, dataStr) {
  const { data: consultas, error } = await supabaseClient
    .from("consultas")
    .select("*")
    .eq("profissional", profissionalNome)
    .eq("data", dataStr)
    .in("status_geral", ["agendada", "pendente_pagamento"]);

  if (error || !consultas) return [];

  const agora = Date.now();
  const ativas = [];
  const idsParaRemover = [];

  consultas.forEach(c => {
    if (c.status_geral === "agendada") {
      ativas.push(c);
    } else if (c.status_geral === "pendente_pagamento") {
      // Pega o timestamp de criação (created_at do Supabase ou do próprio ID)
      const criacaoMs = c.created_at ? new Date(c.created_at).getTime() : (parseInt(String(c.id).split('_')[0]) || 0);

      // 🕒 TEMPOS DE TOLERÂNCIA PARA TESTES:
      // Reduzimos para 1 minuto tanto para avulsa quanto para pacote para facilitar seus testes!
      const limiteMs = 60 * 1000;

      if (agora - criacaoMs <= limiteMs) {
        ativas.push(c); // Menos de 1 minuto: ainda está reservado
      } else {
        idsParaRemover.push(c.id); // Passou de 1 minuto sem pagar: expira e libera o horário automaticamente
      }
    }
  });

  // Remove as reservas pendentes expiradas do banco de dados em segundo plano
  if (idsParaRemover.length > 0) {
    supabaseClient.from("consultas").delete().in("id", idsParaRemover).then();
  }

  return ativas;
};

/* =====================================================
   🔹 FUNÇÕES DA AGENDA E BANCO DE DADOS (SUPABASE)
===================================================== */
window.abrirAgenda = async function (nomeProfissional) {
  try {
    const usuarioLogado = await getUsuarioLogado();

    if (!usuarioLogado) {
      alert("Você precisa acessar sua conta para visualizar a agenda e marcar consultas.");
      window.location.href = "area-paciente.html";
      return;
    }

    // 👇 CADEADO DA FOTO PERFIL 👇
    if (!usuarioLogado.foto_perfil_url) {
      let modalFoto = document.getElementById('modalFaltaFoto');
      if (!modalFoto) {
        const modalHtml = `
            <div id="modalFaltaFoto" style="display: flex; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.8); z-index: 99999; justify-content: center; align-items: center;">
                <div style="background: white; width: 90%; max-width: 400px; padding: 30px; border-radius: 12px; text-align: center; box-shadow: 0 10px 25px rgba(0,0,0,0.2);">
                    <h2 style="color: #d9534f; margin-bottom: 15px;">Ação Necessária!</h2>
                    <p style="color: #555; margin-bottom: 20px; font-size: 14px; line-height: 1.5;">Sua identidade precisa ser validada. Atualize sua foto agora para prosseguir com agendamentos.</p>
                    <input type="file" id="fotoAtualizacao" accept="image/*" capture="user" style="width: 100%; padding: 10px; margin-bottom: 20px; border: 1px solid #ccc; border-radius: 5px;">
                    <button onclick="salvarFotoPendente()" style="background: #0F766E; color: white; border: none; padding: 12px 20px; border-radius: 6px; font-weight: bold; width: 100%; cursor: pointer;">Salvar e Continuar</button>
                    <button onclick="document.getElementById('modalFaltaFoto').remove()" style="background: transparent; color: #888; border: none; margin-top: 15px; cursor: pointer; font-weight: bold;">Cancelar</button>
                </div>
            </div>
        `;
        document.body.insertAdjacentHTML('beforeend', modalHtml);
      } else {
        modalFoto.style.display = 'flex';
      }
      return;
    }

    // 👇 OTIMIZAÇÃO: Busca o profissional direto do banco
    const { data: prof, error } = await supabaseClient
      .from('profissionais')
      .select('*')
      .eq('nome', nomeProfissional)
      .single();

    if (error || !prof) {
      alert("Profissional inválido ou não encontrado.");
      return;
    }
    profissionalAtual = prof;

    const urlParams = new URLSearchParams(window.location.search);
    const is_pacote = urlParams.get('tipo') === 'pacote';
    const hoje = new Date();

    // 👇 CONTAGEM DINÂMICA DE SESSÕES E VALIDAÇÃO DE PACOTES 👇
    window.sessaoAtualPacote = 1;

    if (is_pacote) {
      const espAlvo = (profissionalAtual.especialidade || "").toLowerCase();
      if (!espAlvo.includes('psic') && !espAlvo.includes('fono')) {
        alert("⚠️ ESPECIALIDADE INVÁLIDA\n\nPacotes estão disponíveis APENAS para Psicologia e Fonoaudiologia.");
        return;
      }

      const familiaEsp = espAlvo.includes('psic') ? 'psic' : 'fono';
      const idPacoteAtual = localStorage.getItem('pacoteIdEmAndamento');

      // Só interessam sessões não canceladas: pagas (agendada) ou rascunho (pendente_pagamento)
      const { data: sessoesPacote } = await supabaseClient
        .from('consultas')
        .select('id, profissional, especialidade, status_geral, pacote_id')
        .eq('paciente_cpf', usuarioLogado.cpf)
        .eq('is_pacote', true)
        .in('status_geral', ['agendada', 'pendente_pagamento']);

      const daMesmaEsp = (sessoesPacote || []).filter(s => (s.especialidade || "").toLowerCase().includes(familiaEsp));
      const agora = Date.now();
      const criacaoMs = s => parseInt(String(s.id).split('_')[0]) || 0;

      // 1) RASCUNHOS: sessões 1-3 ainda sem pagamento. Só vale o rascunho do pacote em montagem agora.
      const rascunhos = daMesmaEsp.filter(s => s.status_geral === 'pendente_pagamento');
      let rascunhosAtuais = rascunhos.filter(s => idPacoteAtual && s.pacote_id === idPacoteAtual);
      let idsAbandonados = rascunhos.filter(s => !(idPacoteAtual && s.pacote_id === idPacoteAtual)).map(s => s.id);

      if (rascunhosAtuais.length > 0) {
        const maisAntiga = Math.min(...rascunhosAtuais.map(criacaoMs));
        const expirou = (agora - maisAntiga) > window.TEMPO_RASCUNHO_PACOTE_MS;
        if (expirou || rascunhosAtuais.length >= 4) {
          idsAbandonados = idsAbandonados.concat(rascunhosAtuais.map(s => s.id));
          rascunhosAtuais = [];
          localStorage.removeItem('pacoteIdEmAndamento');
        }
      }

      if (idsAbandonados.length > 0) {
        await supabaseClient.from('consultas').delete().in('id', idsAbandonados);
      }

      // 2) PACOTE PAGO EM ANDAMENTO (não pode 2 pacotes da mesma especialidade ao mesmo tempo)
      // ✅ CORRIGIDO: Considera apenas pacotes que possuem sessões agendadas ativas
      const agoraTimestamp = Date.now();
      const pacoteAtivo = daMesmaEsp.find(s => {
        if (s.status_geral !== 'agendada') return false;
        // Verifica se a data da consulta ainda é futura
        const [ano, mes, dia] = s.data.split("-");
        const [h, m] = (s.hora || "00:00").split(":");
        const dataConsultaMs = new Date(ano, mes - 1, dia, parseInt(h), parseInt(m)).getTime();
        return dataConsultaMs >= agoraTimestamp;
      });

      if (pacoteAtivo) {
        alert(`⚠️ AGENDAMENTO BLOQUEADO\n\nVocê já possui um pacote ativo nesta especialidade com o(a) profissional:\n🧑‍⚕️ ${pacoteAtivo.profissional}\n\nConclua as sessões desse pacote antes de agendar outro da mesma especialidade.`);
        return;
      }

      // 3) CONTADOR REAL: próxima sessão = rascunhos já reservados + 1
      window.sessaoAtualPacote = rascunhosAtuais.length + 1;
      if (window.sessaoAtualPacote === 1) localStorage.removeItem('pacoteIdEmAndamento');
    }

    // Lógica simplificada para bloqueio de agendamento por taxa (Se você tiver uma coluna "bloqueado" na tabela pacientes, fica ainda mais fácil no futuro).
    // Aqui adaptamos a verificação consultando o banco.
    if (!is_pacote) {
      const { data: ultimasCanceladas } = await supabaseClient
        .from('consultas')
        .select('*')
        .eq('paciente_cpf', usuarioLogado.cpf)
        .gte('num_reagendamentos', 2);

      let especialidadeAlvo = (profissionalAtual.especialidade || "").toLowerCase();
      let bloqueado = false;

      if (ultimasCanceladas) {
        // Precisaria cruzar com os profissionais para checar especialidade, mas por questão de performance, o ideal é o backend gerenciar um status de "bloqueio_especialidade_x" no perfil do paciente. 
        // Mantemos a lógica baseada na consulta puxada.
        for (let c of ultimasCanceladas) {
          const { data: profCancelado } = await supabaseClient.from('profissionais').select('especialidade').eq('nome', c.profissional).single();
          if (profCancelado && profCancelado.especialidade.toLowerCase() === especialidadeAlvo) {
            let [ano, mes, dia] = c.data.split("-");
            let limite30Dias = new Date(new Date(ano, mes - 1, dia).getTime() + (30 * 24 * 60 * 60 * 1000));
            if (hoje <= limite30Dias) {
              bloqueado = true;
              break;
            }
          }
        }
      }

      if (bloqueado) {
        alert("⚠️ AGENDAMENTO BLOQUEADO por pendência de taxa de reoperacionalização...");
        return;
      }
    }

    if (!profissionalAtual.agenda) profissionalAtual.agenda = { turnos: ["manha", "tarde", "noite"] };

    let avisoPacoteHtml = "";

    // Aviso quando a agenda do profissional ainda não abriu
    let avisoInicioHtml = "";
    const inicioAgendaAviso = window.agendaInicioProfissional(profissionalAtual);
    if (inicioAgendaAviso) {
      const d0 = new Date();
      const hojeStr = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, "0")}-${String(d0.getDate()).padStart(2, "0")}`;
      if (inicioAgendaAviso > hojeStr) {
        const [a, m, d] = inicioAgendaAviso.split("-");
        avisoInicioHtml = `<div style="background: #E0F2F1; color: #0F4C5C; padding: 10px; text-align: center; font-weight: bold; border-radius: 6px; margin-bottom: 15px; border: 1px solid #99d5cf;">📅 Agenda disponível a partir de ${d}/${m}/${a}</div>`;
      }
    }

    // 👇 CORREÇÃO: Tiramos a variável velha e usamos apenas 'is_pacote'
    if (is_pacote) {
      avisoPacoteHtml = `<div style="background: #FFF3CD; color: #856404; padding: 10px; text-align: center; font-weight: bold; border-radius: 6px; margin-bottom: 15px; border: 1px solid #FFEEBA;">📦 MODO PACOTE ATIVADO (Sessão ${window.sessaoAtualPacote}/4) - Suas escolhas seguirão a regra de 30 dias.</div>`;
    }

    const agenda = document.getElementById("agendaContainer");
    if (agenda) {
      agenda.innerHTML = `
            <div class="agenda-box">
            ${avisoPacoteHtml}
            <h2>Agenda de ${nomeProfissional}</h2>
            ${avisoInicioHtml}
            <div id="calendario"></div>
            <h3>Horários disponíveis</h3>
            <div id="horarios"></div>
            <br>
            <button onclick="confirmarConsulta()" class="btn-primary">Avançar</button>
            <button onclick="fecharAgenda()" class="btn-secondary">Fechar</button>
            </div>
          `;
      agenda.style.display = "flex";
      window.gerarCalendario();
    }
  } catch (error) {
    console.error("Erro na função abrirAgenda:", error);
  }
};

window.confirmarConsulta = async function () {
  const urlParams = new URLSearchParams(window.location.search);
  const is_pacote = urlParams.get('tipo') === 'pacote';

  const valorExibir = is_pacote
    ? parseFloat(profissionalAtual.valor_pacote || 0).toFixed(2).replace('.', ',')
    : parseFloat(profissionalAtual.valor || 0).toFixed(2).replace('.', ',');

  const labelTipoConsulta = is_pacote ? "Pacote Promocional (4 sessões)" : "Consulta Avulsa";

  if (!dataSelecionada || !horarioSelecionado) {
    alert("Escolha um dia e um horário para a consulta.");
    return;
  }
  const [ano, mes, dia] = dataSelecionada.split("-");
  const dataFormatada = `${dia}/${mes}/${ano}`;
  const agenda = document.getElementById("agendaContainer");

  let [h, m] = horarioSelecionado.split(":");
  let minFim = parseInt(m) + 50;
  let hFim = parseInt(h);
  if (minFim >= 60) { hFim += 1; minFim -= 60; }
  const horaFimStr = `${hFim.toString().padStart(2, '0')}:${minFim.toString().padStart(2, '0')}`;

  let numSessao = window.sessaoAtualPacote || 1;
  let formPagamentoHTML = "";
  let textoBotao = "Confirmar Consulta e Pagar";
  let avisoDetalhesPacote = "";

  // Bloco de data/horário: consulta avulsa = 1 linha; pacote = lista com as 4 sessões
  let blocoDataHora = `
            <p style="margin-bottom: 8px;"><strong>Data escolhida:</strong> ${dataFormatada}</p>
            <p><strong>Horário:</strong> ${horarioSelecionado} às ${horaFimStr}</p>`;

  if (is_pacote) {
    const fmtData = d => { const [aa, mm, dd] = d.split('-'); return `${dd}/${mm}/${aa}`; };
    const fimDe = hhmm => {
      let [hh, mi] = hhmm.split(':').map(Number);
      mi += 50;
      if (mi >= 60) { hh += 1; mi -= 60; }
      return `${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
    };

    // Sessões já reservadas (rascunho) deste pacote + a que está sendo escolhida agora
    let sessoesLista = [];
    const idPacote = localStorage.getItem('pacoteIdEmAndamento');
    if (idPacote && numSessao > 1) {
      const usuarioConf = await getUsuarioLogado();
      if (usuarioConf) {
        const { data: anteriores } = await supabaseClient
          .from('consultas')
          .select('id, data, hora')
          .eq('paciente_cpf', usuarioConf.cpf)
          .eq('pacote_id', idPacote)
          .eq('status_geral', 'pendente_pagamento');
        sessoesLista = (anteriores || [])
          .sort((x, y) => (parseInt(x.id) || 0) - (parseInt(y.id) || 0))
          .map(x => ({ data: x.data, hora: String(x.hora).slice(0, 5), atual: false }));
      }
    }
    sessoesLista.push({ data: dataSelecionada, hora: horarioSelecionado, atual: true });

    blocoDataHora = `
            <p style="margin-bottom: 8px;"><strong>Suas sessões do pacote:</strong></p>
            ${sessoesLista.map((x, i) => `
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 8px 10px; margin-bottom: 6px; border-radius: 6px; font-size: 14px; border: 1px solid ${x.atual ? '#0F766E' : '#cce3e6'}; background: ${x.atual ? '#e0f2f1' : '#fff'};">
                <strong>Sessão ${i + 1}/4${x.atual ? ' (esta)' : ''}</strong>
                <span>${fmtData(x.data)} · ${x.hora} às ${fimDe(x.hora)}</span>
              </div>`).join('')}`;
  }

  if (is_pacote) {
    avisoDetalhesPacote = `
      <div style="background: #e0f2f1; border: 1px solid #b2dfdb; padding: 12px; border-radius: 6px; margin-bottom: 15px; text-align: left;">
        <p style="font-size: 13px; color: #00695c; margin: 0 0 5px 0;">📦 <strong>Regra do Pacote (4 Sessões):</strong></p>
        <p style="font-size: 12px; color: #004d40; margin: 0;">Você está agendando agora a <strong>Sessão ${numSessao} de 4</strong> deste pacote com o(a) profissional <strong>${profissionalAtual.nome}</strong>.</p>
      </div>
    `;
  }

  if (is_pacote && numSessao < 4) {
    formPagamentoHTML = `
        <div style="margin-bottom: 25px; text-align: left; background: #fff3cd; padding: 15px; border-radius: 8px; border: 1px solid #ffeeba;">
          <h4 style="color: #856404; margin-bottom: 5px;">📦 Sessão ${numSessao}/4 - Sem cobrança imediata</h4>
          <p style="font-size: 14px; color: #856404; margin: 0;">Esta sessão será reservada agora. <strong>O pagamento total do pacote só será cobrado na 4ª e última sessão.</strong></p>
          <input type="hidden" name="metodoPagamento" value="gratis">
        </div>
      `;
    textoBotao = `Confirmar e Agendar Sessão ${numSessao}/4`;
  } else {
    formPagamentoHTML = `
        <div style="margin-bottom: 25px; text-align: left; background: #fff; padding: 15px; border-radius: 8px; border: 1px solid #ddd;">
          <h4 style="color: #0f4c5c; margin-bottom: 15px;">Forma de Pagamento:</h4>
          <label style="display: flex; align-items: center; gap: 10px; margin-bottom: 12px; cursor: pointer; font-size: 15px; color: #444;">
              <input type="radio" name="metodoPagamento" value="pix" checked style="width: 18px; height: 18px;">
              💠 PIX (Aprovação imediata sem sair da tela)
          </label>
          <label style="display: flex; align-items: center; gap: 10px; cursor: pointer; font-size: 15px; color: #444;">
              <input type="radio" name="metodoPagamento" value="cartao" style="width: 18px; height: 18px;">
              💳 Cartão de Crédito (Via Mercado Pago)
          </label>
        </div>
      `;
    if (is_pacote && numSessao === 4) textoBotao = "Pagar Pacote Completo (4ª Sessão)";
  }

  if (agenda) {
    agenda.innerHTML = `
        <div class="agenda-box" style="max-height: 90vh; overflow-y: auto;">
          <h2 style="color: #0f4c5c;">Confirme seu Agendamento</h2>
          <div style="background: #f4f9f9; padding: 20px; border-radius: 8px; margin: 15px 0; text-align: left; border: 1px solid #cce3e6;">
            ${avisoDetalhesPacote}
            <p style="margin-bottom: 10px; font-size: 15px;">Profissional:</p>
            <h3 style="color: #0E5F73; margin-bottom: 15px; font-size: 20px;">${profissionalAtual.nome}</h3>
            ${blocoDataHora}
            <hr style="border: 0; border-top: 1px solid #cce3e6; margin: 10px 0;">
            <p style="font-size: 15px; color: #0F766E;"><strong>${labelTipoConsulta}:</strong> R$ ${valorExibir}</p>
          </div>
          
          ${formPagamentoHTML}

          <div style="display: flex; gap: 10px; justify-content: space-between;">
            <button type="button" onclick="finalizarAgendamento(this)" class="btn-primary" style="flex: 1; margin: 0;">${textoBotao}</button>
            <button type="button" onclick="abrirAgenda('${profissionalAtual.nome}')" class="btn-secondary" style="flex: 1; margin: 0; background: #888; color: #fff;">Voltar e Alterar</button>
          </div>
        </div>
      `;
  }
};

/* =====================================================
   🔹 FINALIZAR AGENDAMENTO (Criação e Pagamento via Mercado Pago)
===================================================== */
window.finalizarAgendamento = async function (botaoElement) {
  if (botaoElement) {
    botaoElement.innerText = "Processando...";
    botaoElement.disabled = true;
  }

  const usuarioLogado = await getUsuarioLogado();
  if (!usuarioLogado) return;

  const urlParams = new URLSearchParams(window.location.search);
  const is_pacote = urlParams.get('tipo') === 'pacote';
  const uniqueId = Date.now() + "_" + Math.random().toString(36).substr(2, 9);
  let numSessao = window.sessaoAtualPacote || 1;

  // TRAVA DE HORÁRIO
  const consultasAtivas = await window.obterConsultasAtivasDoDia(profissionalAtual.nome, dataSelecionada);
  // ✅ CORRIGIDO: Compara apenas HH:MM ignorando os segundos
  const conflito = consultasAtivas.filter(c => c.hora && c.hora.substring(0, 5) === horarioSelecionado.substring(0, 5));

  if (conflito && conflito.length > 0) {
    alert("⚠️ Este horário acabou de ser ocupado! Por favor, escolha outro.");
    if (botaoElement) { botaoElement.innerText = "Confirmar Consulta"; botaoElement.disabled = false; }
    return;
  }

  // ID DO PACOTE
  let meuPacoteId = null;
  if (is_pacote) {
    if (numSessao === 1) {
      meuPacoteId = "PAC_" + Date.now();
      localStorage.setItem('pacoteIdEmAndamento', meuPacoteId);
    } else {
      meuPacoteId = localStorage.getItem('pacoteIdEmAndamento') || ("PAC_" + Date.now());
    }
  }

  const novaConsulta = {
    id: uniqueId,
    profissional: profissionalAtual.nome,
    especialidade: profissionalAtual.especialidade,
    data: dataSelecionada,
    hora: horarioSelecionado,
    paciente_cpf: usuarioLogado.cpf,
    status_geral: "pendente_pagamento",
    is_pacote: is_pacote,
    pacote_id: meuPacoteId,
    meet_link: null // em vez de fixar https://meet.jit.si/...
  };

  const { error: erroInsert } = await supabaseClient.from("consultas").insert([novaConsulta]);
  if (erroInsert) {
    alert("Erro ao reservar horário.");
    if (botaoElement) { botaoElement.innerText = "Confirmar Consulta"; botaoElement.disabled = false; }
    return;
  }

  const metodoInput = document.querySelector('input[name="metodoPagamento"]:checked') || document.querySelector('input[name="metodoPagamento"][type="hidden"]');
  const metodoSelecionado = metodoInput ? metodoInput.value : 'pix';

  // LÓGICA DAS SESSÕES 1, 2 e 3 (Não atualiza para agendada, apenas avança)
  if (metodoSelecionado === 'gratis') {
    const agenda = document.getElementById("agendaContainer");
    if (agenda) {
      agenda.innerHTML = `
          <div class="agenda-box" style="text-align: center; padding: 40px 20px;">
            <h2 style="color: #2E7D32;">Sessão ${numSessao} de 4 reservada!</h2>
            <p style="margin-top: 15px; color: #555;">O agendamento final ocorrerá após o pagamento da 4ª sessão.</p>
            <button type="button" onclick="abrirAgenda('${profissionalAtual.nome}')" class="btn-primary" style="width: 100%; margin-top: 25px; background-color: #0E5F73;">📅 Agendar a Próxima Sessão</button>
          </div>
        `;
    }
    return;
  }

  if (is_pacote && numSessao === 4) {
    localStorage.removeItem('pacoteIdEmAndamento');
  }

  let valorFinal = is_pacote ? Number(profissionalAtual.valor_pacote) : Number(profissionalAtual.valor);

  const { data: respostaPagamento, error: erroPagamento } = await supabaseClient.functions.invoke('processar-pagamento', {
    body: {
      consultaId: uniqueId,
      pacienteCpf: usuarioLogado.cpf,
      tipoAcao: is_pacote ? 'pacote' : 'consulta_normal',
      sessaoPacote: numSessao,
      valorConsulta: valorFinal,
      metodoPagamento: metodoSelecionado
    }
  });

  if (erroPagamento) {
    alert("Erro ao gerar pagamento.");
    if (botaoElement) { botaoElement.innerText = "Confirmar Consulta e Pagar"; botaoElement.disabled = false; }
    return;
  }

  if (respostaPagamento && respostaPagamento.isPixAPI) {
    const agenda = document.getElementById("agendaContainer");
    agenda.innerHTML = `
      <div class="agenda-box" style="text-align: center; padding: 30px;">
        <h2 style="color: #0F4C5C;">Pague com PIX</h2>
        <img src="data:image/png;base64,${respostaPagamento.qrCodeBase64}" style="width: 200px; margin-bottom: 20px;">
        <div style="display: flex; gap: 5px; margin-bottom: 20px;">
            <input type="text" id="pixCopiaCola" value="${respostaPagamento.qrCodeCopiaCola}" readonly style="flex: 1; padding: 10px; font-size: 12px;">
            <button onclick="navigator.clipboard.writeText(document.getElementById('pixCopiaCola').value)" style="background: #0F766E; color: white; padding: 10px;">Copiar</button>
        </div>
        <div id="statusPagamentoAoVivo"><p style="color: #d9534f; font-weight: bold;">⏳ Aguardando pagamento...</p></div>
      </div>
    `;

    // 1. FUNÇÃO PRINCIPAL DE VERIFICAÇÃO DO PIX:
    const verificarStatusPix = async () => {
      const { data: statusConsulta } = await supabaseClient
        .from("consultas")
        .select("status_geral")
        .eq("id", respostaPagamento.consultaId)
        .single();

      if (statusConsulta && statusConsulta.status_geral === "agendada") {
        clearInterval(radarDePagamento);
        document.removeEventListener("visibilitychange", aoVoltarParaAba);

        if (is_pacote) {
          await supabaseClient.from("consultas").update({ status_geral: "agendada" }).eq("pacote_id", meuPacoteId);
        }

        document.getElementById("statusPagamentoAoVivo").innerHTML = `<p style="color: #2E7D32; font-weight: bold; font-size: 18px;">✅ Pagamento Confirmado!</p>`;
        setTimeout(() => { window.location.href = `sucesso.html?id=${respostaPagamento.consultaId}`; }, 1500);
      }
    };

    // 2. RADAR PADRÃO (Roda a cada 3 segundos)
    const radarDePagamento = setInterval(verificarStatusPix, 3000);

    // 3. VERIFICAÇÃO AO VOLTAR PARA A ABA NO TELEMÓVEL
    const aoVoltarParaAba = () => {
      if (document.visibilityState === "visible") {
        const textoStatus = document.getElementById("statusPagamentoAoVivo");
        if (textoStatus) {
          textoStatus.innerHTML = `<p style="color: #0F766E; font-weight: bold;">⏳ Verificando pagamento bancário...</p>`;
        }
        verificarStatusPix();
      }
    };
    document.addEventListener("visibilitychange", aoVoltarParaAba);

    return;
  }

  // 👇 REDIRECIONAMENTO AO MERCADO PAGO (Agora dentro da função!)
  if (respostaPagamento && (respostaPagamento.url || respostaPagamento.init_point)) {
    const urlCheckout = respostaPagamento.url || respostaPagamento.init_point;
    window.location.href = urlCheckout;
    return;
  }

  // Se chegou aqui e não veio nem Pix nem URL de Cartão, avisa o erro
  alert("❌ Não foi possível gerar o link de pagamento do cartão. Verifique o console ou contate o suporte.");
  if (botaoElement) {
    botaoElement.innerText = "Confirmar Consulta e Pagar";
    botaoElement.disabled = false;
  }
}; // 👈 FIM CORRETO DA FUNÇÃO finalizarAgendamento

window.fecharAgenda = function () {
  const agenda = document.getElementById("agendaContainer");
  if (agenda) agenda.style.display = "none";
  profissionalAtual = null;
  dataSelecionada = null;
  horarioSelecionado = null;
}

/* =====================================================
   🔹 SISTEMA DE AGENDAMENTO (CALENDÁRIO E HORÁRIOS)
===================================================== */
// Todas as agendas só abrem a partir desta data (AAAA-MM-DD)...
const AGENDA_INICIO_GERAL = "2027-01-04";
// ...exceto os profissionais de teste abaixo (comparados pelo nome, sem acento e sem diferenciar maiúsculas)
const PROFISSIONAIS_SEM_RESTRICAO_AGENDA = ["Profissional 6"];

window.agendaInicioProfissional = function (prof) {
  if (!prof || !prof.nome) return AGENDA_INICIO_GERAL;
  const norm = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const isento = PROFISSIONAIS_SEM_RESTRICAO_AGENDA.some(n => norm(n) === norm(prof.nome));
  return isento ? null : AGENDA_INICIO_GERAL;
};

window.gerarCalendario = function () {
  const calendario = document.getElementById("calendario");
  if (!calendario) return;
  calendario.innerHTML = "";

  const diasSemanaNomes = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  diasSemanaNomes.forEach(dia => {
    let div = document.createElement("div");
    div.innerText = dia;
    div.style.fontWeight = "bold";
    div.style.textAlign = "center";
    div.style.color = "#0f4c5c";
    calendario.appendChild(div);
  });

  const agora = new Date();
  const limiteTempo = new Date(agora.getTime());
  const limite2Meses = new Date(agora.getFullYear(), agora.getMonth() + 2, agora.getDate());
  let dataAtual = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());

  let diaSemanaAtual = dataAtual.getDay();
  for (let i = 0; i < diaSemanaAtual; i++) calendario.appendChild(document.createElement("div"));

  while (dataAtual <= limite2Meses) {
    let div = document.createElement("div");
    div.classList.add("dia");
    div.innerText = `${dataAtual.getDate().toString().padStart(2, '0')}/${(dataAtual.getMonth() + 1).toString().padStart(2, '0')}`;

    let diaSemana = dataAtual.getDay();
    let dataStr = `${dataAtual.getFullYear()}-${(dataAtual.getMonth() + 1).toString().padStart(2, '0')}-${dataAtual.getDate().toString().padStart(2, '0')}`;

    const inicioAgenda = window.agendaInicioProfissional(profissionalAtual);
    if (((diaSemana === 0 || diaSemana === 6) && !atendeFimDeSemana(profissionalAtual)) || (inicioAgenda && dataStr < inicioAgenda)) {
      div.classList.add("indisponivel");
    } else {
      div.classList.add("disponivel");
      div.onclick = (e) => window.selecionarDia(dataStr, e.target);
    }

    calendario.appendChild(div);
    dataAtual.setDate(dataAtual.getDate() + 1);
  }
};

window.selecionarDia = function (dataStr, elementoClicado) {
  dataSelecionada = dataStr;
  horarioSelecionado = null;
  document.querySelectorAll("#calendario .dia").forEach(d => d.style.outline = "none");
  elementoClicado.style.outline = "3px solid #0E5F73";
  window.mostrarHorarios();
};

window.mostrarHorarios = async function () {
  const horariosDiv = document.getElementById("horarios");
  horariosDiv.innerHTML = "Carregando horários...";

  const agora = new Date();
  const limiteTempo = new Date(agora.getTime());
  let [ano, mes, dia] = dataSelecionada.split("-");

  const inicioAgenda = window.agendaInicioProfissional(profissionalAtual);
  if (inicioAgenda && dataSelecionada < inicioAgenda) {
    horariosDiv.innerHTML = "Esta agenda ainda não está aberta para esta data.";
    return;
  }

  let slots = window.gerarSlotsProfissional();

  const consultasDoDia = await window.obterConsultasAtivasDoDia(profissionalAtual.nome, dataSelecionada);

  horariosDiv.innerHTML = "";

  slots.forEach(hora => {
    let div = document.createElement("div");
    div.classList.add("horario");

    let [h, m] = hora.split(":");
    let dataHoraSlot = new Date(ano, mes - 1, dia, parseInt(h), parseInt(m));

    let minFim = parseInt(m) + 50;
    let hFim = parseInt(h);
    if (minFim >= 60) { hFim += 1; minFim -= 60; }
    const horaFimStr = `${hFim.toString().padStart(2, '0')}:${minFim.toString().padStart(2, '0')}`;

    div.innerText = hora === "12:00" ? "12:00 (Almoço)" : `${hora} - ${horaFimStr}`;

    // 👇 SOLUÇÃO: Lê apenas os 5 primeiros caracteres (HH:MM) para ignorar os segundos do banco 👇
    let ocupado = consultasDoDia ? consultasDoDia.some(c => c.hora.substring(0, 5) === hora.substring(0, 5)) : false;

    if (hora === "12:00" || dataHoraSlot < limiteTempo || ocupado) {
      div.classList.add("horario-indisponivel");
      // 👇 SOLUÇÃO: Força bruta do CSS com !important para garantir a cor cinza 👇
      div.style.setProperty('background-color', '#e0e0e0', 'important');
      div.style.setProperty('color', '#999999', 'important');
      div.style.setProperty('border-color', '#cccccc', 'important');
      div.style.setProperty('cursor', 'not-allowed', 'important');
      div.style.setProperty('text-decoration', 'line-through', 'important');
      div.onclick = null;
    } else {
      div.classList.add("horario-disponivel");
      div.onclick = (e) => {
        horarioSelecionado = hora;
        document.querySelectorAll("#horarios .horario").forEach(el => el.style.outline = "none");
        e.target.style.outline = "3px solid #000";
      };
    }
    horariosDiv.appendChild(div);
  });
};

window.gerarSlotsProfissional = function () {
  const turnos = profissionalAtual.agenda.turnos;
  let slots = [];
  if (turnos.includes("manha")) { for (let h = 6; h < 12; h++) slots.push(`${h.toString().padStart(2, '0')}:00`); }
  if (turnos.includes("tarde")) { for (let h = 13; h < 18; h++) slots.push(`${h.toString().padStart(2, '0')}:00`); }
  if (turnos.includes("noite")) { for (let h = 18; h < 22; h++) slots.push(`${h.toString().padStart(2, '0')}:00`); }
  if (turnos.includes("manha") || turnos.includes("tarde")) { if (!slots.includes("12:00")) slots.push("12:00"); }
  return slots.sort();
}

window.verificarStatusDia = async function (dataVerificar, dataStr, limiteTempo) {
  let slots = window.gerarSlotsProfissional();
  if (slots.length === 0) return "indisponivel";

  // OTIMIZAÇÃO: Bloqueia o horário tanto para consultas confirmadas quanto para as que estão aguardando o pagamento do Mercado Pago
  const consultasDoDia = await window.obterConsultasAtivasDoDia(profissionalAtual.nome, dataStr);

  let totalSlotsValidos = 0;
  let slotsOcupados = 0;

  slots.forEach(hora => {
    let [h, m] = hora.split(":");
    let dataHoraSlot = new Date(dataVerificar.getFullYear(), dataVerificar.getMonth(), dataVerificar.getDate(), parseInt(h), parseInt(m));
    if (dataHoraSlot >= limiteTempo) {
      if (hora !== "12:00") {
        totalSlotsValidos++;
        let ocupado = consultasDoDia ? consultasDoDia.some(c => c.hora && c.hora.substring(0, 5) === hora.substring(0, 5)) : false;
        if (ocupado) slotsOcupados++;
      }
    }
  });

  if (totalSlotsValidos === 0 || totalSlotsValidos === slotsOcupados) return "indisponivel";
  return "disponivel";
}

/* =====================================================
   🔹 CONTINUAÇÃO: EFETIVAR CANCELAMENTO (SUPABASE)
===================================================== */

window.abrirModalCancelar = function (consultaId, profissional, data, hora, isPacote, sessaoNumero, pacoteId) {
  consultaParaCancelar = {
    id: consultaId,
    profissional: profissional,
    data: data,
    hora: hora,
    is_pacote: isPacote,
    sessaoNumero: sessaoNumero,
    pacote_id: pacoteId
  };

  const divConfirmacao = document.getElementById("estadoConfirmacao");
  const divSucesso = document.getElementById("estadoSucesso");

  if (divConfirmacao) {
    divConfirmacao.classList.remove("hidden");
    // 👇 Muda o texto dependendo se é Pacote ou Consulta Avulsa 👇
    if (isPacote) {
      divConfirmacao.innerHTML = `
            <h3 style="color: #d9534f; margin-bottom: 10px;">Cancelar Pacote Inteiro</h3>
            <p style="color: #555; margin-bottom: 25px; font-size: 14px;">Você está prestes a cancelar <strong>TODAS AS CONSULTAS</strong> deste pacote. Esta ação não pode ser desfeita.</p>
            <div style="display: flex; justify-content: center; gap: 15px;">
              <button onclick="efetivarCancelamento()" class="btn-primary" style="background-color: #d9534f;">Sim, Cancelar Pacote</button>
              <button onclick="fecharModalCancelar()" class="btn-secondary">Não</button>
            </div>
          `;
    } else {
      divConfirmacao.innerHTML = `
            <h3 style="color: #d9534f; margin-bottom: 10px;">Cancelar e Reembolsar</h3>
            <p style="color: #555; margin-bottom: 25px; font-size: 14px;">Tem certeza que deseja cancelar? O valor da consulta será estornado para a sua forma de pagamento original.</p>
            <div style="display: flex; justify-content: center; gap: 15px;">
              <button onclick="efetivarCancelamento()" class="btn-primary" style="background-color: #d9534f;">Sim, Cancelar</button>
              <button onclick="fecharModalCancelar()" class="btn-secondary">Não</button>
            </div>
          `;
    }
  }

  if (divSucesso) divSucesso.classList.add("hidden");

  const modalCanc = document.getElementById("modalCancelar");
  if (modalCanc) modalCanc.classList.add("active");
};

window.efetivarCancelamento = async function () {
  const usuarioLogado = await getUsuarioLogado();
  if (!usuarioLogado || !consultaParaCancelar) return;

  const bloqueio = await avaliarBloqueioCancelamento(consultaParaCancelar);
  if (bloqueio.bloqueado) {
    alert(`⚠️ Cancelamento bloqueado:\n\n${bloqueio.motivo}`);
    fecharModalCancelar();
    if (window.atualizarDashboardPaciente) window.atualizarDashboardPaciente();
    return;
  }

  const divConfirmacao = document.getElementById("estadoConfirmacao");
  const divSucesso = document.getElementById("estadoSucesso");
  if (divConfirmacao) {
    divConfirmacao.classList.remove("hidden");
    divConfirmacao.innerHTML = `<h3 style="color: #0F4C5C;">Processando cancelamento...</h3><p style="color: #555;">Aguarde um momento.</p>`;
  }

  // 👇 SE FOR PACOTE: valida/estorna primeiro e só então atualiza o banco 👇
  if (consultaParaCancelar.is_pacote) {
    if (!consultaParaCancelar.pacote_id) {
      alert("Não foi possível identificar o pacote para cancelamento.");
      fecharModalCancelar();
      return;
    }

    const { data, error } = await supabaseClient.functions.invoke('processar-reembolso', {
      body: {
        consultaId: consultaParaCancelar.id,
        isPacote: true,
        pacoteId: consultaParaCancelar.pacote_id
      }
    });

    if (error || (data && data.erro)) {
      console.error("Erro no cancelamento/reembolso do pacote:", error || (data && data.erro));
      alert((data && data.erro) || "Não foi possível cancelar/reembolsar o pacote. Contate o suporte.");
      fecharModalCancelar();
      return;
    }

    // Garante status atualizado mesmo se o reembolso não tiver alterado todas as linhas
    const { error: errUpdate } = await supabaseClient
      .from("consultas")
      .update({ status_geral: 'cancelada' })
      .eq('pacote_id', consultaParaCancelar.pacote_id)
      .neq('status_geral', 'cancelada_reembolsada');

    if (errUpdate) {
      console.error("Erro ao atualizar status do pacote:", errUpdate);
      alert("O reembolso foi processado, mas houve erro ao atualizar o status do pacote.");
      fecharModalCancelar();
      return;
    }

    if (divConfirmacao) divConfirmacao.classList.add("hidden");
    if (divSucesso) divSucesso.classList.remove("hidden");
    return;
  }

  // 👇 SE FOR CONSULTA AVULSA, SEGUE O FLUXO NORMAL 👇
  const { data, error } = await supabaseClient.functions.invoke('processar-reembolso', {
    body: {
      consultaId: consultaParaCancelar.id,
      isPacote: false
    }
  });

  if (error || (data && data.erro)) {
    console.error("Erro no reembolso:", error || (data && data.erro));
    alert((data && data.erro) || "Não foi possível realizar o cancelamento. Contate o suporte.");
    fecharModalCancelar();
    return;
  }

  const { error: errAvulsa } = await supabaseClient
    .from("consultas")
    .update({ status_geral: 'cancelada' })
    .eq('id', consultaParaCancelar.id)
    .neq('status_geral', 'cancelada_reembolsada');

  if (errAvulsa) {
    console.error("Erro ao atualizar status da consulta:", errAvulsa);
    alert("O reembolso foi processado, mas houve erro ao atualizar o status da consulta.");
    fecharModalCancelar();
    return;
  }

  if (divConfirmacao) divConfirmacao.classList.add("hidden");
  if (divSucesso) divSucesso.classList.remove("hidden");
};

window.fecharModalCancelar = function () {
  const modalCanc = document.getElementById("modalCancelar");
  if (modalCanc) modalCanc.classList.remove("active");
  consultaParaCancelar = null;
}

window.fecharModalSucesso = function () {
  const modalCanc = document.getElementById("modalCancelar");
  if (modalCanc) modalCanc.classList.remove("active");
  consultaParaCancelar = null;
  window.location.reload(); // Recarrega para atualizar a tela
}

/* =====================================================
   🔹 INTEGRAÇÃO COM VÍDEO CHAMADA EM TEMPO REAL
===================================================== */

// Ajuste para um link fixo de contingência (ex.: sala de suporte/reunião) se quiser
const LINK_CONTINGENCIA_VIDEO = "";

function mostrarAvisoChamada(urlPrincipal, onTentarNovamente) {
  const antigo = document.getElementById("modalFallbackChamada");
  if (antigo) antigo.remove();

  const linkContingenciaHtml = LINK_CONTINGENCIA_VIDEO
    ? `<a href="${escaparHTML(LINK_CONTINGENCIA_VIDEO)}" target="_blank" rel="noopener noreferrer"
         style="display:inline-block;margin-top:10px;color:#0F766E;font-weight:700;text-decoration:underline;">
         Abrir sala de contingência
       </a>`
    : `<p style="font-size:12px;color:#64748b;margin-top:10px;">
         Se o servidor de vídeo continuar fora do ar, acione o suporte da plataforma (contato@portalintegrasaude.com.br) para o atendimento.
       </p>`;

  const html = `
    <div id="modalFallbackChamada" style="position:fixed;inset:0;background:rgba(0,0,0,0.72);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px;">
      <div style="background:#fff;max-width:440px;width:100%;padding:24px;border-radius:12px;text-align:center;box-shadow:0 12px 30px rgba(0,0,0,0.25);">
        <h3 style="color:#b91c1c;margin:0 0 10px;">Servidor de videochamada indisponível</h3>
        <p style="color:#334155;font-size:14px;line-height:1.5;margin:0 0 18px;">
          Não foi possível abrir a sala automaticamente (o serviço de vídeo pode estar indisponível ou o navegador bloqueou o pop-up).
        </p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          <button type="button" id="btnTentarChamadaNovamente"
            style="background:#0F766E;color:#fff;border:none;padding:10px 18px;border-radius:8px;font-weight:700;cursor:pointer;">
            🔄 Tentar novamente
          </button>
          ${urlPrincipal ? `<a href="${escaparHTML(urlPrincipal)}" target="_blank" rel="noopener noreferrer"
            style="background:#0E5F73;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:700;">
            Abrir link direto
          </a>` : ""}
          <button type="button" onclick="document.getElementById('modalFallbackChamada').remove()"
            style="background:#e2e8f0;color:#334155;border:none;padding:10px 16px;border-radius:8px;font-weight:700;cursor:pointer;">
            Fechar
          </button>
        </div>
        ${linkContingenciaHtml}
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML("beforeend", html);
  const btnRetry = document.getElementById("btnTentarChamadaNovamente");
  if (btnRetry && typeof onTentarNovamente === "function") {
    btnRetry.onclick = () => {
      document.getElementById("modalFallbackChamada")?.remove();
      onTentarNovamente();
    };
  }
}

// Serviço principal: Jitsi. A sala reserva (Daily) é oferecida caso ele falhe.
function abrirSala(consulta, onTentarNovamente) {
  const url = consulta.meet_link || `https://meet.jit.si/IntegraSaude-${consulta.sala_codigo || consulta.id}`;
  const aba = window.open(url, "_blank");
  if (aba) aba.opener = null;
  else mostrarAvisoChamada(url, onTentarNovamente);
  oferecerSalaReserva(consulta.id, onTentarNovamente);
}

// O navegador não consegue detectar o erro 502 em outra aba, por isso a troca é por botão
function oferecerSalaReserva(consultaId, onTentarNovamente) {
  document.getElementById("avisoSalaReserva")?.remove();
  document.body.insertAdjacentHTML("beforeend", `
    <div id="avisoSalaReserva" style="position:fixed;right:16px;bottom:16px;z-index:99998;max-width:300px;background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:14px;box-shadow:0 8px 24px rgba(0,0,0,0.2);font-size:13px;color:#334155;">
      <p style="margin:0 0 10px;">A chamada deu erro? <b>Avise a outra pessoa</b>, pois os dois precisam usar a sala reserva.</p>
      <button type="button" id="btnSalaReserva" style="background:#0F766E;color:#fff;border:none;padding:8px 12px;border-radius:6px;font-weight:700;cursor:pointer;">Usar sala reserva</button>
      <button type="button" onclick="this.parentElement.remove()" style="background:none;border:none;color:#64748b;cursor:pointer;margin-left:6px;">Fechar</button>
    </div>`);
  document.getElementById("btnSalaReserva").onclick = () => abrirSalaReserva(consultaId, onTentarNovamente);
}

// Sala reserva: link do Google Meet cadastrado pelo profissional
async function abrirSalaReserva(consultaId) {
  const aba = window.open("", "_blank"); // aberta já no clique, para o navegador não bloquear
  const { data: link, error } = await supabaseClient.rpc("link_meet_da_consulta", { p_consulta_id: String(consultaId) });
  if (error || !link) {
    aba?.close();
    return alert(error ? "Não foi possível abrir a sala reserva." : "O profissional ainda não cadastrou a sala reserva.");
  }
  if (aba) { aba.opener = null; aba.location.href = link; }
  else window.location.href = link;
}

window.salvarLinkMeet = async function () {
  const link = document.getElementById("linkMeetProf").value.trim().split("?")[0];
  const { error } = await supabaseClient.rpc("salvar_link_meet", { p_link: link });
  alert(error ? "Não foi possível salvar. Use um link como https://meet.google.com/abc-defg-hij" : "Sala reserva salva!");
};

document.addEventListener("DOMContentLoaded", async () => {
  const campo = document.getElementById("linkMeetProf");
  if (!campo) return;
  const { data } = await supabaseClient.rpc("meu_link_meet");
  if (data) campo.value = data;
});

let chamadaWebRTC = null; // Mantido por compatibilidade

window.entrarNaChamada = async function (prof, data, hora) {
  const usuarioLogado = await getUsuarioLogado();
  if (!usuarioLogado) return alert("Sessão expirada. Faça login novamente.");

  const { data: consulta } = await supabaseClient
    .from("consultas")
    .select("*")
    .eq("profissional", prof)
    .eq("data", data)
    .eq("hora", hora)
    .eq("paciente_cpf", usuarioLogado.cpf)
    .single();

  if (!consulta) return;

  if (ehConsultaNutricao(consulta) && !(await idsRespondidosPaciente()).has(String(consulta.id))) {
    return alert("Envie o questionário de pré-consulta antes de iniciar.");
  }

  await supabaseClient
    .from("consultas")
    .update({ status_paciente: "na_sala" })
    .eq("id", consulta.id);

  abrirSala(consulta, () => window.entrarNaChamada(prof, data, hora));
};

window.entrarNaChamadaProfissional = async function (prof, data, hora) {
  const { data: consulta } = await supabaseClient
    .from("consultas")
    .select("*")
    .eq("profissional", prof)
    .eq("data", data)
    .eq("hora", hora)
    .single();

  if (!consulta) return;

  if (ehConsultaNutricao(consulta) && !(await idsRespondidosProfissional()).has(String(consulta.id))) {
    return alert("O paciente ainda não enviou o questionário de pré-consulta.");
  }

  await supabaseClient
    .from("consultas")
    .update({ status_profissional: "na_sala" })
    .eq("id", consulta.id);

  abrirSala(consulta, () => window.entrarNaChamadaProfissional(prof, data, hora));
};

window.finalizarConsulta = async function (prof, data, hora) {
  if (confirm("Deseja realmente finalizar esta consulta e marcar como concluída?")) {
    const profLogado = getProfissionalLogado();
    if (!profLogado || profLogado.nome !== prof) return alert("Acesso negado.");

    await supabaseClient
      .from("consultas")
      .update({ status_geral: "finalizada" })
      .eq("profissional", prof)
      .eq("data", data)
      .eq("hora", hora);

    window.location.reload();
  }
};

window.marcarAusencia = async function (prof, data, hora) {
  if (confirm("O paciente não compareceu. Deseja encerrar a consulta por falta?")) {
    await supabaseClient
      .from("consultas")
      .update({ status_geral: "ausente" })
      .eq("profissional", prof)
      .eq("data", data)
      .eq("hora", hora);

    window.location.reload();
  }
};

/* =====================================================
   🔹 FORMULÁRIO DE CONTATO (SALVO NO SUPABASE)
===================================================== */
const formContato = document.getElementById("formContato");

if (formContato) {
  // Máscara automática para o telefone: (00) 00000-0000
  const telContatoInput = document.getElementById("telefoneContato");
  if (telContatoInput) {
    telContatoInput.addEventListener("input", function () {
      let v = this.value.replace(/\D/g, "").substring(0, 11);
      if (v.length > 10) {
        v = v.replace(/^(\d{2})(\d{5})(\d{4})/, "($1) $2-$3");
      } else if (v.length > 6) {
        v = v.replace(/^(\d{2})(\d{4})(\d{0,4})/, "($1) $2-$3");
      } else if (v.length > 2) {
        v = v.replace(/^(\d{2})(\d{0,5})/, "($1) $2");
      } else if (v.length > 0) {
        v = v.replace(/^(\d*)/, "($1");
      }
      this.value = v;
    });
  }

  formContato.addEventListener("submit", async function (e) {
    e.preventDefault();

    const btn = document.getElementById("btnEnviarContato");
    const spanTexto = btn.querySelector("span");
    const textoOriginal = spanTexto ? spanTexto.innerText : btn.innerText;

    if (spanTexto) spanTexto.innerText = "Enviando...";
    else btn.innerText = "⏳ Enviando...";
    btn.disabled = true;

    const novaMensagem = {
      nome: document.getElementById("nomeContato").value.trim(),
      telefone: document.getElementById("telefoneContato").value.trim(),
      email: document.getElementById("emailContato").value.trim(),
      mensagem: document.getElementById("mensagemContato").value.trim()
    };

    const { error } = await supabaseClient
      .from("mensagens_contato")
      .insert([novaMensagem]);

    if (error) {
      console.error(error);
      alert("❌ Ocorreu um erro ao enviar sua mensagem. Tente novamente mais tarde.");
    } else {
      alert("✅ Mensagem enviada com sucesso! A nossa equipe entrará em contato em breve.");
      formContato.reset();
    }

    if (spanTexto) spanTexto.innerText = textoOriginal;
    else btn.innerText = textoOriginal;
    btn.disabled = false;
  });
}

/* =====================================================
   🔹 PAINEL DO ADMINISTRADOR: APROVAR/RECUSAR FICHAS
===================================================== */

// Monta a lista de fichas na tela do Admin buscando do Supabase (mais recentes primeiro)
window.renderizarAdminCandidatos = async function () {
  const listaDiv = document.getElementById("listaCandidatos");
  if (!listaDiv) return;

  listaDiv.innerHTML = "<p style='font-size: 16px; color: #555;'>⏳ Carregando fichas...</p>";

  const { data: candidatos, error } = await supabaseClient
    .from("candidatos_espera")
    .select("*");

  if (error) {
    console.error("Erro ao carregar candidatos:", error);
    listaDiv.innerHTML = "<p style='font-size: 16px; color: #d9534f;'>Erro ao carregar as fichas da fila de espera.</p>";
    return;
  }

  if (!candidatos || candidatos.length === 0) {
    listaDiv.innerHTML = "<p style='font-size: 18px; color: #555;'>Nenhuma ficha aguardando avaliação no momento.</p>";
    return;
  }

  // Extrai o timestamp independente do nome da coluna no banco
  const obterTimestampEnvio = (cand) => {
    const raw = cand.created_at || cand.criado_em || cand.data_envio;
    if (raw) {
      const ts = new Date(raw).getTime();
      if (!isNaN(ts)) return ts;
    }
    // Fallback: pega o timestamp salvo no nome do arquivo (cpf_TIMESTAMP.pdf)
    if (cand.curriculo_path) {
      const match = String(cand.curriculo_path).match(/_(\d+)\.pdf$/i);
      if (match) return Number(match[1]);
    }
    return Number(cand.id) || 0;
  };

  // Ordena do mais recente (primeiro) ao mais antigo (último)
  candidatos.sort((a, b) => obterTimestampEnvio(b) - obterTimestampEnvio(a));

  listaDiv.innerHTML = "";
  candidatos.forEach(cand => {
    // 1. Formata a data de nascimento (YYYY-MM-DD para DD/MM/YYYY)
    let dataNascFormatada = "Não informada";
    if (cand.nascimento) {
      const partes = String(cand.nascimento).split("-");
      if (partes.length === 3) {
        dataNascFormatada = `${partes[2]}/${partes[1]}/${partes[0]}`;
      } else {
        dataNascFormatada = cand.nascimento;
      }
    }

    // 2. Traduz o booleano do banco para Sim/Não
    let atendeOnlineTexto = "Não informado";
    if (cand.atende_online === true) atendeOnlineTexto = "Sim";
    if (cand.atende_online === false) atendeOnlineTexto = "Não";

    // 3. Formata o "Como conheceu" (aceita string ou array)
    let comoConheceuStr = "Não informado";
    if (cand.como_conheceu) {
      comoConheceuStr = Array.isArray(cand.como_conheceu) ? cand.como_conheceu.join(', ') : cand.como_conheceu;
    }

    // 4. Formata dia e hora em que a ficha foi enviada
    let dataEnvioTexto = "Não informada";
    const dataEnvioRaw = cand.created_at || cand.criado_em || cand.data_envio;
    if (dataEnvioRaw) {
      const dtEnvio = new Date(dataEnvioRaw);
      if (!isNaN(dtEnvio.getTime())) {
        const dataStr = dtEnvio.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
        const horaStr = dtEnvio.toLocaleTimeString("pt-BR", {
          timeZone: "America/Sao_Paulo",
          hour: "2-digit",
          minute: "2-digit"
        });
        dataEnvioTexto = `${dataStr} às ${horaStr}`;
      }
    }

    listaDiv.innerHTML += `
      <div style="background: white; padding: 25px; border-radius: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.05); border-left: 6px solid #f39c12; margin-bottom:15px;">
        <h3 style="color: #0F4C5C; font-size: 22px; margin-bottom: 10px;">${escaparHTML(cand.nome)} <span style="font-size: 16px; color: #777;">(${escaparHTML(cand.profissao)})</span></h3>
        
        <div style="display: flex; gap: 40px; margin-bottom: 20px; font-size: 14px; color: #444; flex-wrap: wrap;">
          <div>
            <p><strong>CPF:</strong> ${escaparHTML(cand.cpf)}</p>
            <p><strong>Data Nasc.:</strong> ${escaparHTML(dataNascFormatada)}</p>
            <p><strong>Registro:</strong> ${escaparHTML(cand.registro)} - ${escaparHTML(cand.estado)}</p>
            <p><strong>Experiência:</strong> ${escaparHTML(cand.exp)} anos</p>
          </div>
          <div>
            <p><strong>Telefone:</strong> ${escaparHTML(cand.telefone)}</p>
            <p><strong>E-mail:</strong> ${escaparHTML(cand.email)}</p>
            <p><strong>Público:</strong> ${escaparHTML(cand.publico)}</p>
            <p><strong>Atende Online?:</strong> ${escaparHTML(atendeOnlineTexto)}</p>
          </div>
        </div>
        
        <p style="font-size: 14px; color: #444; margin-bottom: 10px;"><strong>Áreas de atuação:</strong> ${escaparHTML(cand.atuacao)}</p>
        <p style="font-size: 14px; color: #444; margin-bottom: 10px;"><strong>Como conheceu:</strong> ${escaparHTML(comoConheceuStr)}</p>
        <p style="font-size: 14px; color: #444; margin-bottom: 14px;"><strong>Endereço:</strong> ${escaparHTML(cand.rua)}, ${escaparHTML(cand.numero)} ${cand.complemento ? ' - ' + escaparHTML(cand.complemento) : ''} - ${escaparHTML(cand.bairro)}, ${escaparHTML(cand.cidade)}/${escaparHTML(cand.uf)} (CEP: ${escaparHTML(cand.cep)})</p>
        
        <p style="font-size: 13px; color: #0F4C5C; margin-bottom: 12px;"><strong>🕒 Enviado em:</strong> ${escaparHTML(dataEnvioTexto)}</p>

        ${cand.curriculo_path ? `<button onclick="abrirCurriculo('${escaparHTML(cand.curriculo_path)}')" style="background:#0F766E; color:white; border:none; padding:10px 20px; border-radius:6px; cursor:pointer; font-weight:bold; margin-bottom:15px;">📄 Ver currículo</button>` : ""}
        
        <div style="display: flex; gap: 15px;">
          <button onclick='aprovarCandidato("${escaparHTML(cand.cpf)}")' style="background: #28a745; color: white; border: none; padding: 10px 20px; border-radius: 6px; cursor: pointer; font-weight: bold;">✅ CADASTRAR (Aprovar e Enviar Whats)</button>
          <button onclick="recusarCandidato('${escaparHTML(cand.cpf)}')" style="background: #d9534f; color: white; border: none; padding: 10px 20px; border-radius: 6px; cursor: pointer; font-weight: bold;">❌ RECUSAR (Apagar e Enviar Whats)</button>
        </div>
      </div>
    `;
  });
};

// Ação CADASTRAR (Aprovar)
window.aprovarCandidato = async function (cpf) {
  // 1. Pega os dados do candidato no banco
  const { data: cand, error: errCand } = await supabaseClient.from("candidatos_espera").select("*").eq("cpf", cpf).single();
  if (errCand || !cand) {
    alert("Erro ao localizar os dados do candidato.");
    return;
  }

  // 2. Trava de segurança: Verifica se este profissional já foi cadastrado na tabela oficial
  const { data: profExistente } = await supabaseClient.from("profissionais").select("cpf").eq("cpf", cpf).maybeSingle();

  if (!profExistente) {
    const senhaProvisoria = cand.cpf.substring(0, 6);
    const novoProfissional = {
      nome: cand.nome,
      cpf: cand.cpf,
      email: cand.email,
      telefone: cand.telefone,
      senha: senhaProvisoria,
      registro: cand.registro,
      especialidade: cand.profissao,
      estadoReg: cand.estado,
      miniBio: "Profissional da Integra Saúde.",
      imagem_url: "img/logo-integra.png",
      agenda: { turnos: ["manha", "tarde", "noite"] },
      valor: 1.00,
      valor_pacote: 3.00
    };

    // Insere na tabela de profissionais
    const { error: errInsert } = await supabaseClient.from("profissionais").insert([novoProfissional]);
    if (errInsert) {
      alert("Erro ao cadastrar profissional: " + errInsert.message);
      return;
    }
  }

  // 3. Remove obrigatoriamente da fila de espera
  const { error: errDelete } = await supabaseClient.from("candidatos_espera").delete().eq("cpf", cpf);

  if (errDelete) {
    alert("Erro ao apagar a ficha da espera. Verifique as políticas de DELETE (RLS) no Supabase.");
    console.error(errDelete);
    return;
  }

  // 4. Envia a mensagem pelo WhatsApp para o número fixo da plataforma com o contato do candidato
  const numeroPlataforma = "5521966437609";
  let msgAprovacao = `Olá, ${cand.nome}! Tudo bem? Aqui é da equipe Integra Saúde.\n\nTemos uma excelente notícia: avaliamos a sua ficha e você acaba de ser integrado(a) à nossa plataforma! 🎉\n\nSua senha provisória de acesso ao painel são os 6 primeiros dígitos do seu CPF.`;

  // ✅ CORRIGIDO: Usa o número oficial da clínica
  window.open(`https://api.whatsapp.com/send?phone=${numeroPlataforma}&text=${encodeURIComponent(msgAprovacao)}`, "_blank", "noopener,noreferrer");

  // 5. Atualiza a tela imediatamente
  await renderizarAdminCandidatos();
};

// Ação RECUSAR
window.recusarCandidato = async function (cpf) {
  if (confirm("Tem certeza que deseja recusar e apagar esta ficha?")) {
    const { data: cand } = await supabaseClient.from("candidatos_espera").select("nome, telefone").eq("cpf", cpf).single();

    // Apaga diretamente do banco
    const { error: errDelete } = await supabaseClient.from("candidatos_espera").delete().eq("cpf", cpf);

    if (errDelete) {
      alert("Erro ao apagar a ficha. Verifique as políticas de DELETE (RLS) no Supabase.");
      console.error(errDelete);
      return;
    }

    if (cand && cand.telefone) {
      const numeroPlataforma = "5521966437609";
      let msgRecusa = `Olá, ${cand.nome}. Tudo bem? Aqui é da equipe Integra Saúde.\n\nAgradecemos o interesse, mas infelizmente não seguiremos com a sua integração à plataforma neste momento. Manteremos seus dados em nosso banco de talentos.`;

      // ✅ CORRIGIDO: Usa o número oficial da clínica
      window.open(`https://api.whatsapp.com/send?phone=${numeroPlataforma}&text=${encodeURIComponent(msgRecusa)}`, "_blank", "noopener,noreferrer");
    }

    // Atualiza a tela imediatamente
    await renderizarAdminCandidatos();
  }
};

/* =====================================================
   🔹 SISTEMA DE REAGENDAMENTO (MUDANÇA DE DATA/PROFISSIONAL)
===================================================== */
window.abrirModalReagendar = async function (profissionalNome, dataOriginal, horaOriginal) {
  const usuarioLogado = await getUsuarioLogado();
  if (!usuarioLogado) return alert("Sessão expirada. Faça login novamente.");

  const { data: consultaAtual } = await supabaseClient
    .from("consultas")
    .select("*")
    .eq("paciente_cpf", usuarioLogado.cpf)
    .eq("profissional", profissionalNome)
    .eq("data", dataOriginal)
    .eq("hora", horaOriginal)
    .eq("status_geral", "agendada")
    .single();

  if (!consultaAtual) return;

  if (consultaAtual.is_pacote === true) {
    alert("⚠️ REAGENDAMENTO NEGADO\n\nConsultas agendadas através de Pacotes Promocionais não podem ser reagendadas.");
    return;
  }

  let num_reagendamentos = consultaAtual.num_reagendamentos || 0;

  // AVISO DE TAXA EM VEZ DE BLOQUEIO
  if (num_reagendamentos >= 2) {
    alert("⚠️ ATENÇÃO:\nVocê já utilizou os seus 2 reagendamentos gratuitos.\n\nPara confirmar este novo reagendamento, será cobrada uma taxa de 30% do valor da consulta com o profissional selecionado.");
  }

  consultaParaReagendar = consultaAtual;

  const { data: profOriginal } = await supabaseClient.from("profissionais").select("especialidade").eq("nome", profissionalNome).single();
  if (!profOriginal) return;

  let especialidadeOriginal = profOriginal.especialidade.toLowerCase();
  const { data: todosProfissionais } = await supabaseClient.from("profissionais").select("nome, especialidade, registro, agenda, valor");

  let profsDaMesmaArea = todosProfissionais.filter(p => {
    if (!p.especialidade) return false;
    let espBanco = p.especialidade.toLowerCase();
    if (especialidadeOriginal.includes('psic')) return espBanco.includes('psic');
    if (especialidadeOriginal.includes('nutri')) return espBanco.includes('nutri');
    if (especialidadeOriginal.includes('fono')) return espBanco.includes('fono');
    return espBanco === especialidadeOriginal;
  });

  let select = document.getElementById("selectProfissionalReagendar");
  if (!select) return;

  select.innerHTML = "";
  profsDaMesmaArea.forEach(p => {
    let selected = (p.nome === profissionalNome) ? "selected" : "";
    select.innerHTML += `<option value="${p.nome}" ${selected}>🧑‍⚕️ ${p.nome} (${p.especialidade})</option>`;
  });

  document.getElementById("modalReagendar").classList.add("active");
  window.profissionaisReagendarCache = profsDaMesmaArea;
  window.mudarProfissionalReagendamento();
};

window.confirmarReagendamento = async function (botaoElement) {
  if (!dataSelecionada || !horarioSelecionado) return alert("Selecione um dia e um horário para reagendar.");

  // Feedback visual e trava de duplo clique
  if (botaoElement) {
    botaoElement.innerText = "Processando...";
    botaoElement.disabled = true;
  }

  const usuarioLogado = await getUsuarioLogado();
  if (!usuarioLogado) {
    if (botaoElement) { botaoElement.innerText = "Confirmar Reagendamento"; botaoElement.disabled = false; }
    return;
  }

  let novaContagem = (consultaParaReagendar.num_reagendamentos || 0) + 1;

  // 1. Verifica choque de horário (AGORA BLOQUEANDO PENDENTES TAMBÉM)
  const consultasAtivas = await window.obterConsultasAtivasDoDia(profissionalReagendarAtual.nome, dataSelecionada);
  // ✅ CORRIGIDO:
  const choque = consultasAtivas.filter(c => c.hora && c.hora.substring(0, 5) === horarioSelecionado.substring(0, 5));

  if (choque && choque.length > 0) {
    alert("O horário selecionado acabou de ser ocupado. Por favor, escolha outro.");
    if (botaoElement) { botaoElement.innerText = "Confirmar Reagendamento"; botaoElement.disabled = false; }
    return;
  }

  if (novaContagem > 2) {
    const { data: respostaPagamento, error: erroPagamento } = await supabaseClient.functions.invoke('processar-pagamento', {
      body: {
        consultaId: consultaParaReagendar.id,
        pacienteCpf: usuarioLogado.cpf,
        tipoAcao: 'reagendamento_taxa',
        novoProfissional: profissionalReagendarAtual.nome,
        novaData: dataSelecionada,
        novaHora: horarioSelecionado,
        valorConsulta: profissionalReagendarAtual.valor || 0,
        metodoPagamento: 'cartao' // 👈 ADICIONE ESTA LINHA PARA GARANTIR A URL DO CHECKOUT
      }
    });

    console.log("RESPOSTA PAGAMENTO:", respostaPagamento);

    if (erroPagamento) {
      console.error(erroPagamento);
      alert("Erro ao gerar pagamento da taxa.");
      if (botaoElement) { botaoElement.innerText = "Confirmar Reagendamento"; botaoElement.disabled = false; }
      return;
    }

    // 👈 REDIRECIONAMENTO CORRIGIDO (Sem duplicidade)
    if (respostaPagamento && respostaPagamento.url) {
      window.location.href = respostaPagamento.url;
      return;
    } else {
      alert("Link de pagamento não recebido.");
      if (botaoElement) { botaoElement.innerText = "Confirmar Reagendamento"; botaoElement.disabled = false; }
      return;
    }

  } else {
    // 3. Reagendamento Gratuito (1º e 2º)
    const { error } = await supabaseClient
      .from("consultas")
      .update({
        profissional: profissionalReagendarAtual.nome,
        data: dataSelecionada,
        hora: horarioSelecionado,
        num_reagendamentos: novaContagem,
        status_paciente: null,
        status_profissional: null
      })
      .eq("id", consultaParaReagendar.id);

    if (error) {
      console.error(error);
      alert("Erro ao reagendar consulta.");
      if (botaoElement) { botaoElement.innerText = "Confirmar Reagendamento"; botaoElement.disabled = false; }
      return;
    }

    alert(`Sua consulta foi reagendada com sucesso! Você utilizou ${novaContagem} de 2 reagendamentos gratuitos.`);
    fecharModalReagendar();
    window.location.reload();
  }
};

window.fecharModalReagendar = function () {
  document.getElementById("modalReagendar").classList.remove("active");
  consultaParaReagendar = null;
  profissionalReagendarAtual = null;
  dataSelecionada = null;
  horarioSelecionado = null;
};

window.mudarProfissionalReagendamento = function () {
  let nomeEscolhido = document.getElementById("selectProfissionalReagendar").value;
  // Puxa do cache que criamos no abrirModalReagendar
  profissionalReagendarAtual = window.profissionaisReagendarCache.find(p => p.nome === nomeEscolhido);
  if (!profissionalReagendarAtual.agenda) profissionalReagendarAtual.agenda = { turnos: ["manha", "tarde", "noite"] };

  dataSelecionada = null; horarioSelecionado = null;
  document.getElementById("horariosReagendar").innerHTML = "";
  window.gerarCalendarioReagendar();
};

/* =====================================================
   🔹 SISTEMA DE REAGENDAMENTO (CALENDÁRIO)
===================================================== */
window.gerarCalendarioReagendar = function () {
  const calendario = document.getElementById("calendarioReagendar");
  if (!calendario) return;
  calendario.innerHTML = "";

  const diasSemanaNomes = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  diasSemanaNomes.forEach(dia => {
    let div = document.createElement("div");
    div.innerText = dia;
    div.style.fontWeight = "bold";
    div.style.textAlign = "center";
    div.style.color = "#0f4c5c";
    calendario.appendChild(div);
  });

  const agora = new Date();
  const limiteTempo = new Date(agora.getTime());
  const limite2Meses = new Date(agora.getFullYear(), agora.getMonth() + 2, agora.getDate());
  let dataAtual = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());

  let diaSemanaAtual = dataAtual.getDay();
  for (let i = 0; i < diaSemanaAtual; i++) calendario.appendChild(document.createElement("div"));

  while (dataAtual <= limite2Meses) {
    let div = document.createElement("div");
    div.classList.add("dia");
    div.innerText = `${dataAtual.getDate().toString().padStart(2, '0')}/${(dataAtual.getMonth() + 1).toString().padStart(2, '0')}`;

    let diaSemana = dataAtual.getDay();
    let dataStr = `${dataAtual.getFullYear()}-${(dataAtual.getMonth() + 1).toString().padStart(2, '0')}-${dataAtual.getDate().toString().padStart(2, '0')}`;

    const inicioAgendaReag = window.agendaInicioProfissional(profissionalReagendarAtual);
    if (((diaSemana === 0 || diaSemana === 6) && !atendeFimDeSemana(profissionalReagendarAtual)) || (inicioAgendaReag && dataStr < inicioAgendaReag)) {
      div.classList.add("indisponivel");
    } else {
      let profSalvo = profissionalAtual;
      profissionalAtual = profissionalReagendarAtual;

      div.classList.add("disponivel");
      div.onclick = (e) => window.selecionarDiaReagendar(dataStr, e.target);

      profissionalAtual = profSalvo;
    }

    calendario.appendChild(div);
    dataAtual.setDate(dataAtual.getDate() + 1);
  }
};

window.selecionarDiaReagendar = function (dataStr, elementoClicado) {
  dataSelecionada = dataStr; horarioSelecionado = null;
  document.querySelectorAll("#calendarioReagendar .dia").forEach(d => d.style.outline = "none");
  elementoClicado.style.outline = "3px solid #0E5F73";
  window.mostrarHorariosReagendar();
};

window.mostrarHorariosReagendar = async function () {
  const horariosDiv = document.getElementById("horariosReagendar");
  horariosDiv.innerHTML = "Carregando horários...";

  const agora = new Date(); const limiteTempo = new Date(agora.getTime());
  let [ano, mes, dia] = dataSelecionada.split("-");

  const inicioAgendaReag = window.agendaInicioProfissional(profissionalReagendarAtual);
  if (inicioAgendaReag && dataSelecionada < inicioAgendaReag) {
    horariosDiv.innerHTML = "Esta agenda ainda não está aberta para esta data.";
    return;
  }

  let profSalvo = profissionalAtual; profissionalAtual = profissionalReagendarAtual;
  let slots = window.gerarSlotsProfissional();
  profissionalAtual = profSalvo;

  const consultasDoDia = await window.obterConsultasAtivasDoDia(profissionalReagendarAtual.nome, dataSelecionada);

  horariosDiv.innerHTML = "";

  slots.forEach(hora => {
    let div = document.createElement("div"); div.classList.add("horario");

    let [h, m] = hora.split(":");
    let dataHoraSlot = new Date(ano, mes - 1, dia, parseInt(h), parseInt(m));

    let minFim = parseInt(m) + 50;
    let hFim = parseInt(h);
    if (minFim >= 60) { hFim += 1; minFim -= 60; }
    const horaFimStr = `${hFim.toString().padStart(2, '0')}:${minFim.toString().padStart(2, '0')}`;

    div.innerText = hora === "12:00" ? "12:00 (Almoço)" : `${hora} - ${horaFimStr}`;

    let ocupado = consultasDoDia ? consultasDoDia.some(c => c.hora.substring(0, 5) === hora.substring(0, 5)) : false;
    let isHorarioAntigo = (profissionalReagendarAtual.nome === consultaParaReagendar.profissional && dataSelecionada === consultaParaReagendar.data && hora === consultaParaReagendar.hora.substring(0, 5));

    if (hora === "12:00" || dataHoraSlot < limiteTempo || (ocupado && !isHorarioAntigo)) {
      div.classList.add("horario-indisponivel");
      div.style.setProperty('background-color', '#e0e0e0', 'important');
      div.style.setProperty('color', '#999999', 'important');
      div.style.setProperty('border-color', '#cccccc', 'important');
      div.style.setProperty('cursor', 'not-allowed', 'important');
      div.style.setProperty('text-decoration', 'line-through', 'important');
      div.onclick = null;
    } else {
      div.classList.add("horario-disponivel");
      if (isHorarioAntigo) div.style.setProperty('background-color', '#2a9fec', 'important');
      div.onclick = (e) => {
        horarioSelecionado = hora;
        document.querySelectorAll("#horariosReagendar .horario").forEach(el => el.style.outline = "none");
        e.target.style.outline = "3px solid #000";
      };
    }
    horariosDiv.appendChild(div);
  });
};

/* =====================================================
   🔹 6. LOGIN DE SEGURANÇA DO ADMINISTRADOR (SUPABASE)
===================================================== */
const formLoginAdmin = document.getElementById("formLoginAdmin");
if (formLoginAdmin) {
  if (localStorage.getItem("adminLogado") === "true") {
    document.getElementById("secaoLoginAdmin").classList.add("hidden");
    document.getElementById("conteudoAdmin").classList.remove("hidden");
    window.renderizarAdminCandidatos();
  }

  formLoginAdmin.addEventListener("submit", async function (e) {
    e.preventDefault();
    const userDigitado = document.getElementById("usuarioAdmin").value.trim();
    const senhaDigitada = document.getElementById("senhaAdmin").value;

    const btnSubmit = formLoginAdmin.querySelector("button[type='submit']");
    const textoOriginal = btnSubmit ? btnSubmit.innerText : "Entrar no Painel";
    if (btnSubmit) {
      btnSubmit.innerText = "⏳ Verificando...";
      btnSubmit.disabled = true;
    }

    try {
      // Consulta diretamente a tabela de administradores no Supabase
      const { data: adminEncontrado, error } = await window.supabaseClient
        .from("administradores")
        .select("*")
        .eq("usuario", userDigitado)
        .eq("senha", senhaDigitada)
        .single();

      if (error || !adminEncontrado) {
        alert("Usuário ou senha incorretos! Acesso negado.");
        document.getElementById("senhaAdmin").value = "";
        if (btnSubmit) {
          btnSubmit.innerText = textoOriginal;
          btnSubmit.disabled = false;
        }
        return;
      }

      // Login bem-sucedido!
      localStorage.setItem("adminLogado", "true");
      localStorage.setItem("adminUsuario", userDigitado); // 👈 Salva o login do admin atual
      document.getElementById("secaoLoginAdmin").classList.add("hidden");
      document.getElementById("conteudoAdmin").classList.remove("hidden");
      window.renderizarAdminCandidatos();

    } catch (err) {
      console.error("Erro ao validar credenciais do administrador:", err);
      alert("Erro de conexão ao verificar credenciais. Tente novamente.");
      if (btnSubmit) {
        btnSubmit.innerText = textoOriginal;
        btnSubmit.disabled = false;
      }
    }
  });
}

window.sairAdmin = function () {
  localStorage.removeItem("adminLogado");
  window.location.reload();
};

/* =====================================================
   🔹 7. FUNÇÕES DO NOVO PAINEL ADMINISTRADOR (DASHBOARD)
===================================================== */
window.mudarAbaAdmin = function (aba) {
  document.getElementById("abaVisaoGeral").classList.add("hidden");
  document.getElementById("abaTriagem").classList.add("hidden");
  document.getElementById("abaProfissionais").classList.add("hidden");
  document.getElementById("abaFinanceiro").classList.add("hidden");

  if (document.getElementById("abaContatos")) {
    document.getElementById("abaContatos").classList.add("hidden");
  }

  if (document.getElementById("abaBlog")) {
    document.getElementById("abaBlog").classList.add("hidden");
  }

  document.querySelectorAll(".sidebar-menu li").forEach(li => li.classList.remove("ativo"));

  if (aba === 'visaoGeral') {
    document.getElementById("abaVisaoGeral").classList.remove("hidden");
    document.getElementById("menuVisaoGeral").classList.add("ativo");
    window.renderizarAdminVisaoGeral();
  } else if (aba === 'triagem') {
    document.getElementById("abaTriagem").classList.remove("hidden");
    document.getElementById("menuTriagem").classList.add("ativo");
    window.renderizarAdminCandidatos();
  } else if (aba === 'profissionais') {
    document.getElementById("abaProfissionais").classList.remove("hidden");
    document.getElementById("menuProfissionais").classList.add("ativo");
    window.renderizarAdminProfissionais();
  } else if (aba === 'financeiro') {
    document.getElementById("abaFinanceiro").classList.remove("hidden");
    document.getElementById("menuFinanceiro").classList.add("ativo");
    window.renderizarAdminFinanceiro();
  } else if (aba === 'contatos') {
    if (document.getElementById("abaContatos")) document.getElementById("abaContatos").classList.remove("hidden");
    if (document.getElementById("menuContatos")) document.getElementById("menuContatos").classList.add("ativo");
    window.renderizarAdminContatos();
  } else if (aba === 'blog') {
    if (document.getElementById("abaBlog")) document.getElementById("abaBlog").classList.remove("hidden");
    if (document.getElementById("menuBlog")) document.getElementById("menuBlog").classList.add("ativo");
    window.renderizarAdminBlog();
  }
}

// OTIMIZADO: Busca totais através da contagem do Supabase
window.renderizarAdminVisaoGeral = async function () {
  const [{ count: countPacientes }, { count: countProfs }, { count: countFichas }, { count: countConsultas }, { count: countMensagens }] = await Promise.all([
    supabaseClient.from("pacientes").select('*', { count: 'exact', head: true }),
    supabaseClient.from("profissionais").select('*', { count: 'exact', head: true }),
    supabaseClient.from("candidatos_espera").select('*', { count: 'exact', head: true }),
    supabaseClient.from("consultas").select('*', { count: 'exact', head: true }),
    supabaseClient.from("mensagens_contato").select('*', { count: 'exact', head: true })
  ]);

  if (document.getElementById("totalPacientesAdmin")) document.getElementById("totalPacientesAdmin").innerText = countPacientes || 0;
  if (document.getElementById("totalProfissionaisAdmin")) document.getElementById("totalProfissionaisAdmin").innerText = countProfs || 0;
  if (document.getElementById("totalFichasAdmin")) document.getElementById("totalFichasAdmin").innerText = countFichas || 0;
  if (document.getElementById("totalConsultasAdmin")) document.getElementById("totalConsultasAdmin").innerText = countConsultas || 0;
  if (document.getElementById("totalMensagensAdmin")) document.getElementById("totalMensagensAdmin").innerText = countMensagens || 0;
}

// OTIMIZADO: Lista profissionais e permite ao Admin editar os valores
window.renderizarAdminProfissionais = async function () {
  const listaDiv = document.getElementById("listaProfissionaisAdmin");
  if (!listaDiv) return;

  const { data: profissionais, error } = await supabaseClient.from("profissionais").select("*");
  const { data: consultas } = await supabaseClient.from("consultas").select("profissional, status_geral");

  listaDiv.innerHTML = "";
  if (error || !profissionais || profissionais.length === 0) {
    listaDiv.innerHTML = "<p>Nenhum profissional cadastrado na plataforma.</p>";
    return;
  }

  profissionais.forEach(prof => {
    let consultasDoProf = consultas ? consultas.filter(c => c.profissional === prof.nome) : [];
    let concluidas = consultasDoProf.filter(c => c.status_geral === 'finalizada').length;
    let futuras = consultasDoProf.filter(c => c.status_geral === 'agendada').length;

    let valInd = parseFloat(prof.valor || 0).toFixed(2).replace('.', ',');
    let valPac = parseFloat(prof.valor_pacote || 0).toFixed(2).replace('.', ',');

    listaDiv.innerHTML += `
      <div style="background: white; padding: 20px; border-radius: 8px; border-left: 5px solid #0F766E; display: flex; justify-content: space-between; align-items: center; box-shadow: 0 2px 8px rgba(0,0,0,0.05); margin-bottom: 15px;">
        <div>
          <h3 style="font-size: 18px; color: #0F4C5C; margin-bottom: 5px;">🧑‍⚕️ ${escaparHTML(prof.nome)}</h3>
          <p style="font-size: 14px; color: #555; margin-bottom: 3px;"><strong>Especialidade:</strong> ${escaparHTML(prof.especialidade)} | <strong>Registro:</strong> ${escaparHTML(prof.registro)}</p>
          <p style="font-size: 14px; color: #555; margin-bottom: 8px;"><strong>Valores Atuais:</strong> Avulso: R$ ${valInd} | Pacote: R$ ${valPac}</p>
          <div style="font-size: 13px; color: #444; display: flex; gap: 15px;">
            <span>📅 <strong>Futuras:</strong> ${futuras}</span>
            <span style="color: #2E7D32;">✅ <strong>Concluídas:</strong> ${concluidas}</span>
          </div>
        </div>
        <div style="display: flex; flex-direction: column; gap: 8px;">
          <button onclick="abrirModalValoresAdmin('${prof.registro}', '${prof.nome.replace(/'/g, "\\'")}', '${valInd}', '${valPac}')" style="background: #0F766E; color: white; border: none; padding: 8px 15px; border-radius: 4px; cursor: pointer; font-weight: bold; font-size: 13px;">💲 Alterar Preços</button>
          <button onclick="removerProfissional('${prof.registro}')" style="background: #d9534f; color: white; border: none; padding: 8px 15px; border-radius: 4px; cursor: pointer; font-weight: bold; font-size: 13px;">🗑️ Remover</button>
        </div>
      </div>
    `;
  });
};

/* =====================================================
   🔹 CONTROLE DE PREÇOS PELO ADMINISTRADOR
===================================================== */
window.abrirModalValoresAdmin = function (registro, nome, valorAtual, valorPacoteAtual) {
  // Remove qualquer modal antigo que tenha ficado preso na tela
  const modalAntigo = document.getElementById('modalAdminValores');
  if (modalAntigo) modalAntigo.remove();

  const modalHtml = `
        <div id="modalAdminValores" style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.7); z-index: 99999; display: flex; justify-content: center; align-items: center;">
            <div style="background: white; padding: 25px; border-radius: 8px; width: 90%; max-width: 400px; text-align: left;">
                <h3 style="color: #0F4C5C; margin-bottom: 15px; font-size: 18px;">Precificação: <span style="color: #555;">${nome}</span></h3>
                
                <label style="font-size: 14px; font-weight: bold; color: #333;">Consulta Individual (R$):</label>
                <!-- Mudamos para type="text" para aceitar vírgulas livremente -->
                <input type="text" inputmode="decimal" id="adminInputValor" value="${valorAtual}" placeholder="Ex: 150,00" style="width: 100%; padding: 10px; margin: 5px 0 15px; border: 1px solid #ccc; border-radius: 4px;">
                
                <label style="font-size: 14px; font-weight: bold; color: #333;">Pacote c/ 4 Sessões (R$):</label>
                <input type="text" inputmode="decimal" id="adminInputPacote" value="${valorPacoteAtual}" placeholder="Ex: 500,00" style="width: 100%; padding: 10px; margin: 5px 0 20px; border: 1px solid #ccc; border-radius: 4px;">
                
                <div style="display: flex; gap: 10px;">
                    <button onclick="salvarValoresAdmin('${registro}')" id="btnSalvarValoresAdmin" style="flex: 1; background: #0F766E; color: white; border: none; padding: 10px; border-radius: 4px; cursor: pointer; font-weight: bold;">💾 Salvar Preços</button>
                    <button onclick="document.getElementById('modalAdminValores').remove()" style="flex: 1; background: #888; color: white; border: none; padding: 10px; border-radius: 4px; cursor: pointer; font-weight: bold;">❌ Cancelar</button>
                </div>
            </div>
        </div>
    `;
  document.body.insertAdjacentHTML('beforeend', modalHtml);
}

window.salvarValoresAdmin = async function (registro) {
  const btnSalvar = document.getElementById("btnSalvarValoresAdmin");
  btnSalvar.innerText = "⏳ Salvando...";
  btnSalvar.disabled = true;

  // Pegamos o que foi digitado e trocamos a vírgula (br) por ponto (eua)
  let textoValor = document.getElementById("adminInputValor").value.replace(',', '.');
  let textoPacote = document.getElementById("adminInputPacote").value.replace(',', '.');

  const valNovo = parseFloat(textoValor) || 0;
  const pacNovo = parseFloat(textoPacote) || 0;

  const { error } = await supabaseClient.from("profissionais").update({
    valor: valNovo,
    valor_pacote: pacNovo
  }).eq("registro", registro);

  if (error) {
    alert("❌ Erro ao atualizar os valores no banco de dados.");
    btnSalvar.innerText = "💾 Salvar Preços";
    btnSalvar.disabled = false;
  } else {
    alert("✅ Valores atualizados com sucesso!");
    document.getElementById('modalAdminValores').remove();
    window.renderizarAdminProfissionais(); // Atualiza a lista na hora
  }
}

window.removerProfissional = async function (registro) {
  if (confirm("⚠️ ATENÇÃO!\n\nTem certeza absoluta que deseja EXCLUIR este profissional da plataforma?\n\nEle será removido da vitrine e não poderá mais acessar o painel. Esta ação não pode ser desfeita.")) {
    const { error } = await supabaseClient.from("profissionais").delete().eq("registro", registro);
    if (!error) {
      alert("Profissional removido com sucesso!");
      window.renderizarAdminProfissionais();
    } else {
      alert("Erro ao remover profissional.");
    }
  }
}

/* =====================================================
   🔹 PAINEL DO ADMINISTRADOR: MENSAGENS DE CONTATO
===================================================== */

window.abaMensagensAdmin = window.abaMensagensAdmin || "ativas";

const ABAS_MENSAGENS_ADMIN = {
  ativas: "btnAbaConversasAtivas",
  respondidas: "btnAbaConversasRespondidas",
  encerradas: "btnAbaConversasEncerradas"
};

window.mudarSubAbaContatos = function (novaAba) {
  window.abaMensagensAdmin = ABAS_MENSAGENS_ADMIN[novaAba] ? novaAba : "ativas";

  Object.entries(ABAS_MENSAGENS_ADMIN).forEach(([aba, idBotao]) => {
    const btn = document.getElementById(idBotao);
    if (!btn) return;
    const ativo = aba === window.abaMensagensAdmin;
    btn.style.backgroundColor = ativo ? "#0F766E" : "#e2e8f0";
    btn.style.color = ativo ? "white" : "#334155";
  });

  window.carregarMensagensAdmin();
};

window.mudarAbaMensagens = function (novaAba) {
  window.mudarSubAbaContatos(novaAba === "encerrado" ? "encerradas" : novaAba);
};

window.renderizarAdminContatos = async function () {
  window.mudarSubAbaContatos(window.abaMensagensAdmin || "ativas");
};

// Rótulo mostrado nas conversas respondidas
function rotuloCanalResposta(msg) {
  const canal = String(msg.canal_resposta || "").toLowerCase();
  if (!canal) return "";
  const quando = msg.respondida_em
    ? " em " + new Date(msg.respondida_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })
    : "";
  const ehZap = canal === "whatsapp";
  const texto = ehZap ? "📱 Respondida por WhatsApp" : "✉️ Respondida por E-mail";
  const cor = ehZap ? "#128C7E" : "#0F766E";
  const fundo = ehZap ? "#e7f8ef" : "#e6f4f1";
  return `<span style="display: inline-block; margin-top: 6px; font-size: 12px; font-weight: bold; color: ${cor}; background: ${fundo}; padding: 4px 10px; border-radius: 999px;">${texto}${escaparHTML(quando)}</span>`;
}

window.carregarMensagensAdmin = async function () {
  const container = document.getElementById("listaContatosAdmin");
  if (!container) return;

  container.innerHTML = "<p>⏳ Carregando mensagens...</p>";

  const { data: mensagens, error } = await supabaseClient
    .from("mensagens_contato")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Erro ao buscar mensagens:", error);
    container.innerHTML = `<p style='color: red;'>Erro ao carregar mensagens: ${escaparHTML(error.message)}</p>`;
    return;
  }

  const todas = mensagens || [];
  const estaEncerrada = (m) => Boolean(m.encerrada);
  const estaRespondida = (m) => !estaEncerrada(m) && Boolean(m.respondida_em || m.canal_resposta);

  const grupos = {
    ativas: todas.filter(m => !estaEncerrada(m) && !estaRespondida(m)),
    respondidas: todas.filter(estaRespondida),
    encerradas: todas.filter(estaEncerrada)
  };

  const elAtivas = document.getElementById("countConversasAtivas");
  const elRespondidas = document.getElementById("countConversasRespondidas");
  const elEncerradas = document.getElementById("countConversasEncerradas");
  if (elAtivas) elAtivas.innerText = grupos.ativas.length;
  if (elRespondidas) elRespondidas.innerText = grupos.respondidas.length;
  if (elEncerradas) elEncerradas.innerText = grupos.encerradas.length;

  const abaAtual = ABAS_MENSAGENS_ADMIN[window.abaMensagensAdmin] ? window.abaMensagensAdmin : "ativas";
  const filtradas = grupos[abaAtual];

  if (filtradas.length === 0) {
    const nomes = { ativas: "ativa", respondidas: "respondida", encerradas: "encerrada" };
    container.innerHTML = `<p style="color: #666; padding: 20px;">Nenhuma conversa ${nomes[abaAtual]} no momento.</p>`;
    return;
  }

  const corBorda = { ativas: "#3498db", respondidas: "#0F766E", encerradas: "#999" }[abaAtual];

  window.mensagensContatoAdmin = {};
  let html = "";
  filtradas.forEach(msg => {
    window.mensagensContatoAdmin[String(msg.id)] = msg;
    const idSeguro = String(msg.id).replace(/[^\w-]/g, "");
    const data = new Date(msg.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
    const telefoneLimpo = (msg.telefone || "").replace(/\D/g, "");
    const linkWhats = `https://wa.me/55${telefoneLimpo}?text=Ol%C3%A1%20${encodeURIComponent(msg.nome || "")}!%20Aqui%20%C3%A9%20da%20equipe%20Integra%20Sa%C3%BAde.`;

    let botoesAcao = "";
    let rotulo = "";

    if (abaAtual !== "encerradas") {
      if (abaAtual === "respondidas") rotulo = rotuloCanalResposta(msg);
      botoesAcao = `
        <a href="${linkWhats}" target="_blank" rel="noopener noreferrer" onclick="marcarMensagemRespondida('${idSeguro}', 'whatsapp')" style="background: #25D366; color: white; padding: 10px 15px; border-radius: 6px; text-decoration: none; font-weight: bold; display: inline-flex; align-items: center; gap: 5px;">
          📱 Responder no WhatsApp
        </a>
        <button type="button" onclick="abrirModalRespostaEmail('${idSeguro}')" style="background: #0F766E; color: white; padding: 10px 15px; border-radius: 6px; border: none; cursor: pointer; font-weight: bold; display: inline-flex; align-items: center; gap: 5px; margin-left: 10px;">
          ✉️ Responder por E-mail
        </button>
        <button type="button" onclick="encerrarConversaAdmin('${idSeguro}')" style="background: #888; color: white; padding: 10px 15px; border-radius: 6px; border: none; cursor: pointer; font-weight: bold; margin-left: 10px; display: inline-flex; align-items: center; gap: 5px;">
          🔒 Encerrar Conversa
        </button>
      `;
    } else {
      rotulo = rotuloCanalResposta(msg);
      botoesAcao = `
        <span style="color: #d9534f; font-weight: bold; display: inline-flex; align-items: center; gap: 5px;">🔒 Conversa Encerrada</span>
      `;
    }

    html += `
      <div style="background: white; padding: 20px; border-radius: 8px; border-left: 5px solid ${corBorda}; box-shadow: 0 2px 5px rgba(0,0,0,0.05); margin-bottom: 15px;">
        <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 10px;">
          <div>
            <h3 style="margin: 0; color: #0F4C5C; font-size: 18px;">${escaparHTML(msg.nome)}</h3>
            <p style="margin: 5px 0; font-size: 13px; color: #666;">📞 ${escaparHTML(msg.telefone)} | ✉️ ${escaparHTML(msg.email)}</p>
            ${rotulo}
          </div>
          <span style="font-size: 12px; color: #888; background: #f0f0f0; padding: 4px 8px; border-radius: 4px;">${data}</span>
        </div>

        <p style="background: #f4f9f9; padding: 15px; border-radius: 6px; font-size: 14px; line-height: 1.5; color: #333; margin-bottom: 15px;">
          "${escaparHTML(msg.mensagem)}"
        </p>

        <div style="display: flex; flex-wrap: wrap; gap: 5px;">
          ${botoesAcao}
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
};

// Registra no banco (função SQL atualizar_mensagem_contato) que a conversa foi respondida
window.marcarMensagemRespondida = async function (id, canal) {
  const { data, error } = await supabaseClient.rpc("atualizar_mensagem_contato", {
    p_id: String(id),
    p_acao: "respondida",
    p_canal: canal
  });

  if (error || data !== true) {
    console.error("Não foi possível registrar a resposta:", error || "mensagem não encontrada");
    alert("A conversa abriu normalmente, mas não consegui movê-la para 'Respondidas'. Verifique se o SQL do Supabase foi executado.");
    return;
  }

  await window.carregarMensagensAdmin();
};

/* =====================================================
   ✉️ MODAL INTERNO DE RESPOSTA POR E-MAIL (HOSTINGER)
===================================================== */
function gerarMensagemAutomaticaContato(msg) {
  const primeiroNome = String(msg.nome || "").trim().split(/\s+/)[0];
  const saudacao = primeiroNome ? `Olá, ${primeiroNome}!` : "Olá!";
  const dataMsg = msg.created_at
    ? new Date(msg.created_at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })
    : "";

  let trechoOriginal = String(msg.mensagem || "").trim();
  if (trechoOriginal.length > 400) {
    trechoOriginal = trechoOriginal.substring(0, 400) + "...";
  }

  return (
    `${saudacao}\n\n` +
    `Recebemos a sua mensagem enviada pelo portal da Integra Saúde e estamos retornando o seu contato.\n\n` +
    `Se precisar complementar alguma informação, basta responder a este e-mail.\n\n` +
    `Atenciosamente,\n` +
    `Equipe Integra Saúde\n` +
    `contato@portalintegrasaude.com.br\n\n` +
    `------------------------------\n` +
    `Mensagem recebida${dataMsg ? ` (${dataMsg})` : ""}:\n` +
    `"${trechoOriginal}"`
  );
}

window.abrirModalRespostaEmail = function (idMensagem) {
  const msg = (window.mensagensContatoAdmin || {})[String(idMensagem)];
  if (!msg) {
    alert("Não foi possível localizar esta mensagem. Atualize a lista e tente novamente.");
    return;
  }

  if (Boolean(msg.encerrada)) {
    alert("Esta conversa já foi encerrada.");
    return;
  }

  const emailDestino = String(msg.email || "").trim();
  if (!emailDestino) {
    alert("Esta mensagem não possui e-mail cadastrado.");
    return;
  }

  // Se quiser forçar uma conta Google específica, coloque aqui o seu Gmail pessoal
  // (ex.: "seuemail@gmail.com"). Deixe vazio para usar a conta que já estiver logada.
  const GMAIL_PESSOAL = "";
  const assunto = "Retorno ao seu contato - Integra Saúde";
  let corpo = gerarMensagemAutomaticaContato(msg);

  // Monta o link de "novo e-mail" do Gmail (o contato@ é enviado pelo Gmail via "Enviar como").
  const montarUrl = (texto) =>
    "https://mail.google.com/mail/?" +
    (GMAIL_PESSOAL ? "authuser=" + encodeURIComponent(GMAIL_PESSOAL) + "&" : "") +
    "view=cm&fs=1" +
    "&to=" + encodeURIComponent(emailDestino) +
    "&su=" + encodeURIComponent(assunto) +
    "&body=" + encodeURIComponent(texto);

  let url = montarUrl(corpo);

  // Links muito longos podem ser cortados pelo navegador: se passar do limite,
  // remove o trecho citado da mensagem original e mantém só o texto de resposta.
  if (url.length > 1900) {
    corpo = corpo.split("------------------------------")[0].trim();
    url = montarUrl(corpo);
  }

  const aba = window.open(url, "_blank");
  if (!aba) {
    alert("O navegador bloqueou a nova aba. Libere pop-ups para este site e clique novamente.");
    return;
  }
  try { aba.opener = null; } catch (e) { /* ignora */ }

  window.marcarMensagemRespondida(idMensagem, "email");
};

window.fecharModalRespostaEmail = function () {
  const modal = document.getElementById("modalResponderEmailAdmin");
  if (modal) modal.style.display = "none";
};

window.encerrarConversaAdmin = async function (id) {
  if (!confirm("Tem certeza que deseja encerrar esta conversa? Ela não poderá mais ser respondida.")) return;

  const { data, error } = await supabaseClient.rpc("atualizar_mensagem_contato", {
    p_id: String(id),
    p_acao: "encerrada"
  });

  if (error) {
    console.error("Erro ao encerrar conversa:", error);
    alert("Erro ao encerrar a conversa: " + error.message + "\n\nSe a mensagem falar em função ou coluna inexistente, execute o SQL no Supabase.");
    return;
  }

  if (data !== true) {
    alert("Não encontrei essa conversa no banco. Atualize a página e tente de novo.");
    return;
  }

  await window.carregarMensagensAdmin();
};

/* =====================================================
   🔹 VARIÁVEL GLOBAL DO PRONTUÁRIO
===================================================== */
let pacienteProntuarioAtual = null;

/* =====================================================
   🔹 ABRIR PRONTUÁRIO (Com exibição da foto do paciente)
===================================================== */
window.abrirProntuario = async function (cpfPaciente, nomePaciente) {
  // Busca os dados completos do paciente no Supabase (incluindo a foto)
  const { data: paciente, error } = await supabaseClient
    .from("pacientes")
    .select("*")
    .eq("cpf", cpfPaciente)
    .single();

  if (error || !paciente) {
    console.error("Erro ao buscar paciente para o prontuário:", error);
    alert("Erro: Dados do paciente não encontrados.");
    return;
  }

  pacienteProntuarioAtual = paciente;

  // Atualiza o nome no modal
  const elNome = document.getElementById("nomePacienteProntuario");
  if (elNome) elNome.innerText = paciente.nome || nomePaciente;

  // Atualiza a foto do paciente no modal (se houver link cadastrado, senão usa uma padrão)
  const elFoto = document.getElementById("fotoPacienteProntuario");
  if (elFoto) {
    elFoto.src = paciente.foto_perfil_url ? paciente.foto_perfil_url : "img/logo-integra.png";
  }

  // Carrega o histórico e exames
  if (typeof window.renderizarHistoricoProntuario === 'function') {
    window.renderizarHistoricoProntuario();
  }

  if (typeof carregarExamesDoPaciente === 'function') {
    carregarExamesDoPaciente(cpfPaciente);
  }

  // Abre o modal
  const modal = document.getElementById("modalProntuario");
  if (modal) modal.classList.add("active");
};

window.fecharProntuario = function () {
  const modal = document.getElementById("modalProntuario");
  if (modal) modal.classList.remove("active");
  pacienteProntuarioAtual = null;
  document.getElementById("textoEvolucao").value = "";
  document.getElementById("textoPrescricao").value = "";
};

/* =====================================================
   🔹 8. PRONTUÁRIO ELETRÔNICO (Renderização com botão Apagar)
===================================================== */
window.renderizarHistoricoProntuario = async function () {
  const historicoDiv = document.getElementById("historicoProntuario");
  if (!historicoDiv) return;

  const profLogado = getProfissionalLogado();
  if (!profLogado || !pacienteProntuarioAtual) return;

  historicoDiv.innerHTML = "<p style='color: #888; font-size: 14px;'>Carregando prontuários...</p>";

  const { data: registros, error } = await supabaseClient
    .from("prontuarios")
    .select("*")
    .eq("paciente_cpf", pacienteProntuarioAtual.cpf)
    .eq("profissional_id", profLogado.id)
    .order("criado_em", { ascending: false });

  historicoDiv.innerHTML = "";

  if (error || !registros || registros.length === 0) {
    historicoDiv.innerHTML = "<p style='color: #888; font-size: 14px;'>Nenhum registro encontrado para este paciente.</p>";
    return;
  }

  registros.forEach(reg => {
    let ehEvolucao = reg.tipo === 'evolucao';
    let corBorda = ehEvolucao ? '#0F4C5C' : '#D62828';
    let icone = ehEvolucao ? '📝 Evolução' : '💊 Prescrição / Solicitação';

    // 🛠️ Botão de apagar removido deste bloco HTML abaixo:
    historicoDiv.innerHTML += `
      <div style="border-left: 4px solid ${corBorda}; background: white; padding: 12px; border-radius: 4px; border: 1px solid #ddd; margin-bottom: 8px; position: relative;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
              <strong style="color: ${corBorda}; font-size: 14px;">${icone}</strong>
              <div style="display: flex; align-items: center; gap: 10px;">
                  <span style="font-size: 12px; color: #888; font-weight: bold;">${reg.data_hora}</span>
              </div>
          </div>
          <p style="font-size: 13px; color: #333; margin: 0; white-space: pre-wrap;">${reg.texto}</p>
      </div>
    `;
  });
};

/* =====================================================
   🔹 FUNÇÃO PARA EXCLUIR UM REGISTRO DO PRONTUÁRIO
===================================================== */
window.excluirRegistroProntuario = async function (registroId) {
  if (confirm("⚠️ Tem certeza que deseja apagar este registro do prontuário?\n\nEsta ação não poderá ser desfeita.")) {
    const { error } = await supabaseClient
      .from("prontuarios")
      .delete()
      .eq("id", registroId);

    if (error) {
      console.error("Erro ao apagar registro:", error);
      alert("❌ Erro ao apagar registro. Verifique a política de exclusão (RLS) no Supabase.");
    } else {
      alert("✅ Registro removido com sucesso!");
      window.renderizarHistoricoProntuario(); // Recarrega a lista do modal na hora
    }
  }
};

window.salvarRegistroProntuario = async function (tipo, enviarEmail) {
  const campoId = tipo === 'evolucao' ? 'textoEvolucao' : 'textoPrescricao';
  const texto = document.getElementById(campoId).value.trim();

  if (!texto) {
    alert(`Por favor, digite a ${tipo === 'evolucao' ? 'evolução' : 'prescrição'} antes de salvar.`);
    return;
  }

  if (confirm("⚠️ ATENÇÃO: Este registro é definitivo e não poderá ser editado. Deseja prosseguir?")) {
    const profLogado = getProfissionalLogado();
    const agora = new Date();
    const dataHoraStr = `${agora.getDate().toString().padStart(2, '0')}/${(agora.getMonth() + 1).toString().padStart(2, '0')}/${agora.getFullYear()} às ${agora.getHours().toString().padStart(2, '0')}:${agora.getMinutes().toString().padStart(2, '0')}`;
    const documentoId = "DOC-" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 6).toUpperCase();

    const novoRegistro = {
      id: documentoId,
      paciente_cpf: pacienteProntuarioAtual.cpf,
      profissional_id: profLogado.id, // 👈 ENVIA O ID NUMÉRICO
      tipo: tipo,
      texto: texto,
      data_hora: dataHoraStr // 👈 NOME EXATO DA COLUNA NO BANCO
    };

    const { error } = await supabaseClient
      .from("prontuarios")
      .insert([novoRegistro]);

    if (error) {
      console.error(error);
      alert("Erro ao salvar o registro no servidor. Verifique o console para mais detalhes.");
      return;
    }

    document.getElementById(campoId).value = "";
    window.renderizarHistoricoProntuario();

    if (enviarEmail && typeof window.enviarEmailProntuario === 'function') {
      window.enviarEmailProntuario(tipo, texto, profLogado, documentoId, dataHoraStr);
    } else {
      alert("Registro salvo com sucesso!");
    }
  }
};

// =====================================================
// 🔹 GERAÇÃO DO MODELO PDF ORGANIZADO (Fica idêntico!)
// =====================================================
// (Eu vou encurtar a visualização dessa função aqui no chat para focar na lógica de banco, 
//  mas no seu código você DEVE MANTER toda a lógica do jsPDF que você já criou perfeitamente).
window.enviarEmailProntuario = async function (tipo, texto, profLogado, documentoId, dataHoraStr) {
  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();

    // 1. CARREGAR A LOGO PARA O PDF
    const carregarLogoBase64 = () => {
      return new Promise((resolve) => {
        let img = new Image();
        img.crossOrigin = 'Anonymous';
        img.onload = () => {
          let canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          let ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          resolve({ data: canvas.toDataURL('image/png'), w: img.width, h: img.height });
        };
        img.onerror = () => resolve(null);
        img.src = 'img/logo.png';
      });
    };

    const logoObj = await carregarLogoBase64();

    // 2. GERAR O QR CODE
    let baseUrl = window.location.origin;

    // Se o PDF for gerado em testes no computador local, força a URL oficial da internet
    if (!baseUrl.startsWith("http") || baseUrl.includes("localhost") || baseUrl === "null") {
      baseUrl = "https://portalintegrasaude.com.br";
    }

    const linkValidacao = baseUrl + "/validar.html?id=" + documentoId;
    const qr = new QRious({
      value: linkValidacao,
      size: 800,
      level: 'H'
    });
    const qrBase64 = qr.toDataURL('image/png');

    // 3. CONFIGURAÇÕES DA PÁGINA
    const margemEsquerda = 15;
    const larguraPagina = 210;
    const alturaPagina = 297;
    const larguraUtil = larguraPagina - (margemEsquerda * 2);

    // Limite da linha do texto (deixa espaço para os Dados do Profissional no final)
    const maxLinha = 205;

    // Novo design do título: Letra com a cor principal e linha fina de sublinhado
    const desenharTituloSublinhado = (titulo, y) => {
      doc.setFontSize(11);
      doc.setTextColor(15, 76, 92);
      doc.setFont("helvetica", "bold");
      doc.text(titulo, margemEsquerda, y);

      // Linha do sublinhado
      doc.setDrawColor(15, 76, 92);
      doc.setLineWidth(0.4);
      doc.line(margemEsquerda, y + 2, margemEsquerda + larguraUtil, y + 2);

      doc.setTextColor(0, 0, 0); // Volta pro preto normal
      return y + 10;
    };

    // Função que desenha a marca d'água e o rodapé em CADA folha
    const aplicarFundoERodape = (isUltimaPagina = false) => {
      // Marca D'água (Centralizada)
      if (logoObj) {
        doc.setGState(new doc.GState({ opacity: 0.1 }));
        const logoW = 120;
        const logoH = (logoObj.h * logoW) / logoObj.w;
        doc.addImage(logoObj.data, 'PNG', (larguraPagina - logoW) / 2, (alturaPagina - logoH) / 2, logoW, logoH);
        doc.setGState(new doc.GState({ opacity: 1.0 }));
      }

      // 🔹 Se for a última página, imprime os DADOS DO PROFISSIONAL no final
      if (isUltimaPagina) {
        let yProf = 220;
        desenharTituloSublinhado("DADOS DO PROFISSIONAL", yProf);

        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        doc.text(`Nome:`, margemEsquerda, yProf + 8);
        doc.setFont("helvetica", "normal");
        doc.text(profLogado.nome, margemEsquerda + 13, yProf + 8);

        doc.setFont("helvetica", "bold");
        doc.text(`Registro:`, margemEsquerda, yProf + 15);
        doc.setFont("helvetica", "normal");
        doc.text(profLogado.registro, margemEsquerda + 19, yProf + 15);
      }

      // 🔹 Caixa do Rodapé - Validação
      let yRodape = 250;
      doc.setFillColor(15, 76, 92);
      doc.rect(margemEsquerda, yRodape, larguraUtil, 7, 'F');
      doc.setFontSize(10);
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.text("Validação do documento", margemEsquerda + 3, yRodape + 5);

      // Textos de Isenção
      yRodape += 11;
      doc.setTextColor(0, 0, 0);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.text("Documento emitido por meio da plataforma Integra Saúde.", margemEsquerda, yRodape);
      doc.text("A responsabilidade clínica é exclusiva do profissional emissor.", margemEsquerda, yRodape + 5);

      // QR Code posicionado à esquerda (Tamanho Reduzido para 16x16)
      doc.addImage(qrBase64, 'PNG', margemEsquerda, yRodape + 8, 16, 16);

      // Código de Autenticação ao lado do QR Code (SEM NEGRITO)
      doc.setFontSize(11);
      doc.setFont("helvetica", "normal");
      doc.text(`CÓDIGO DE AUTENTICAÇÃO: ${documentoId}`, margemEsquerda + 22, yRodape + 18);
    };

    // ==========================================
    // PREENCHENDO O DOCUMENTO
    // ==========================================
    let linhaAtual = 15;

    // Logo no Topo
    if (logoObj) {
      const wTopo = 50;
      const hTopo = (logoObj.h * wTopo) / logoObj.w;
      doc.addImage(logoObj.data, 'PNG', (larguraPagina - wTopo) / 2, linhaAtual, wTopo, hTopo);
      linhaAtual += hTopo + 5;
    } else {
      linhaAtual += 15;
    }

    // Texto INTEGRA SAÚDE abaixo da logo
    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.setTextColor(15, 76, 92);
    const nomeSite = "INTEGRA SAÚDE";
    doc.text(nomeSite, (larguraPagina - doc.getTextWidth(nomeSite)) / 2, linhaAtual);
    linhaAtual += 12;

    // BLOCO 1: DADOS DO PACIENTE
    linhaAtual = desenharTituloSublinhado("DADOS DO PACIENTE", linhaAtual);

    let nomePac = pacienteProntuarioAtual ? pacienteProntuarioAtual.nome : "Não identificado";
    let cpfPac = pacienteProntuarioAtual ? pacienteProntuarioAtual.cpf : "00000000000";
    cpfPac = cpfPac.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");

    let nasc = (pacienteProntuarioAtual && pacienteProntuarioAtual.nascimento)
      ? pacienteProntuarioAtual.nascimento.split('-').reverse().join('/')
      : "Não informada";

    const colunaEsq = margemEsquerda;
    const colunaDir = 120;

    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.text(`Nome:`, colunaEsq, linhaAtual);
    doc.setFont("helvetica", "normal");
    doc.text(nomePac, colunaEsq + 13, linhaAtual);

    doc.setFont("helvetica", "bold");
    doc.text(`Data de nascimento:`, colunaDir, linhaAtual);
    doc.setFont("helvetica", "normal");
    doc.text(nasc, colunaDir + 35, linhaAtual);

    linhaAtual += 7;

    doc.setFont("helvetica", "bold");
    doc.text(`CPF:`, colunaEsq, linhaAtual);
    doc.setFont("helvetica", "normal");
    doc.text(cpfPac, colunaEsq + 10, linhaAtual);

    doc.setFont("helvetica", "bold");
    doc.text(`Data do atendimento:`, colunaDir, linhaAtual);
    doc.setFont("helvetica", "normal");
    doc.text(dataHoraStr, colunaDir + 38, linhaAtual);

    linhaAtual += 12;

    // BLOCO 2: TÍTULO E CORPO DO DOCUMENTO
    let tituloDocumento = "DOCUMENTO";
    let textoConteudo = texto.trim();

    if (tipo === 'evolucao') {
      // Apenas Evolução Clínica usa a 1ª linha como título e a remove do corpo
      const linhasDoTexto = texto.split('\n');
      const primeiraLinha = linhasDoTexto[0] ? linhasDoTexto[0].trim() : "";

      if (primeiraLinha !== "") {
        tituloDocumento = primeiraLinha.toUpperCase();
        linhasDoTexto.shift();
        textoConteudo = linhasDoTexto.join('\n').trim();
      } else {
        tituloDocumento = "EVOLUÇÃO CLÍNICA";
      }
    } else {
      // Prescrição / Solicitação mantém título fixo e preserva todo o texto digitado
      tituloDocumento = "PRESCRIÇÃO / SOLICITAÇÃO";
    }

    if (!textoConteudo) textoConteudo = "Nenhuma observação adicional.";

    linhaAtual = desenharTituloSublinhado(tituloDocumento, linhaAtual);

    doc.setFont("helvetica", "normal");
    const linhasQuebradas = doc.splitTextToSize(textoConteudo, larguraUtil);

    // Paginação: Se o texto for longo, ele cria uma folha nova
    for (let i = 0; i < linhasQuebradas.length; i++) {
      if (linhaAtual > maxLinha) {
        aplicarFundoERodape(false); // Rodapé da página incompleta (sem Dados do Profissional)
        doc.addPage();
        linhaAtual = 20;
      }
      doc.text(linhasQuebradas[i], margemEsquerda, linhaAtual);
      linhaAtual += 6;
    }

    // Aplica o rodapé final na última página (onde ficarão os DADOS DO PROFISSIONAL)
    aplicarFundoERodape(true);

    // ==========================================
    // DOWNLOAD
    // ==========================================
    const sufixoArquivo = tipo === 'evolucao' ? 'Evolucao' : 'Prescricao';
    const nomeArquivoLimpo = nomePac.replace(/\s+/g, '_');
    doc.save(`${sufixoArquivo}_${nomeArquivoLimpo}.pdf`);

  } catch (erro) {
    console.error("Erro na geração do PDF:", erro);
    alert("Ocorreu um erro ao gerar o arquivo PDF. Verifique a aba Console para mais detalhes.");
  }
};

/* =====================================================
   🔹 9. SISTEMA DE VALIDAÇÃO DE DOCUMENTOS (QR CODE)
===================================================== */
if (window.location.pathname.includes("validar")) {
  // 👈 Executa imediatamente sem esperar (evita congelamentos)
  (async function () {
    const params = new URLSearchParams(window.location.search);
    const docId = params.get("id");
    const box = document.getElementById("resultadoBox");

    if (!docId) {
      if (box) box.innerHTML = `
        <div class="status-icon invalid">❌</div>
        <h2 style="color: #d9534f; margin-bottom: 10px;">Documento Inválido</h2>
        <p style="color: #666;">Nenhum código de validação foi fornecido no link.</p>
        <button class="btn-primary" style="margin-top:20px; width:100%;" onclick="window.location.href='index.html'">Acessar o Site</button>
      `;
      return;
    }

    if (box) box.innerHTML = `<p style="color: #666;">Consultando servidor de autenticação...</p>`;

    try {
      // Busca o documento no banco
      const { data: documento, error: errDoc } = await window.supabaseClient
        .from("prontuarios")
        .select("*")
        .eq("id", docId)
        .single();

      if (errDoc || !documento) {
        if (box) box.innerHTML = `
            <div class="status-icon invalid">❌</div>
            <h2>Erro ao validar</h2>
            <p>Documento não encontrado na base de dados ou acesso negado.</p>
          `;
        return;
      }

      // Busca o nome do Paciente com segurança
      let nomePac = "Paciente não identificado";
      if (documento.paciente_cpf) {
        const { data: paciente } = await window.supabaseClient
          .from("pacientes")
          .select("nome")
          .eq("cpf", documento.paciente_cpf)
          .single();
        if (paciente) nomePac = paciente.nome;
      }

      // Busca os dados do Profissional com segurança
      let nomeProf = "Profissional não identificado";
      let regProf = "Não identificado";
      if (documento.profissional_id) {
        const { data: prof } = await window.supabaseClient
          .from("profissionais")
          .select("nome, registro")
          .eq("id", documento.profissional_id)
          .single();
        if (prof) {
          nomeProf = prof.nome;
          regProf = prof.registro;
        }
      }

      let tipoNome = documento.tipo === 'evolucao' ? 'Evolução Clínica (Prontuário)' : 'Prescrição de Exames/Medicamentos';

      // Garante que o CPF vire TEXTO (String) antes de formatar com pontos e traços
      let cpfFormatado = "000.000.000-00";
      if (documento.paciente_cpf) {
        cpfFormatado = String(documento.paciente_cpf).padStart(11, '0').replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
      }

      // Exibe o selo de autenticidade
      if (box) box.innerHTML = `
              <div class="status-icon valid">✅</div>
              <h2 style="color: #2E7D32; margin-bottom: 20px;">Documento Autêntico</h2>
              
              <div class="doc-info">
                <p><strong>Código de Autenticação:</strong> <span style="color:#0F4C5C;">${documento.id}</span></p>
                <p><strong>Tipo de Documento:</strong> ${tipoNome}</p>
                <p><strong>Data de Emissão:</strong> ${documento.data_hora || "Data não registrada"}</p>
                <p><strong>Paciente:</strong> ${nomePac} (CPF: ${cpfFormatado})</p>
                <p><strong>Emitido por:</strong> ${nomeProf} (${regProf})</p>
              </div>
              
              <p style="font-size: 13px; color: #777; margin-bottom: 20px;">Este documento foi assinado e salvo de forma definitiva e imutável no banco de dados da Integra Saúde.</p>
              <button class="btn-primary" style="width:100%;" onclick="window.location.href='index.html'">Voltar para a Integra Saúde</button>
           `;

    } catch (err) {
      console.error("Erro interno ao validar:", err);
      if (box) box.innerHTML = `
            <div class="status-icon invalid">❌</div>
            <h2>Erro no Sistema</h2>
            <p>Ocorreu um problema ao processar os dados. Tente atualizar a página.</p>
        `;
    }
  })();
}

// =====================================================
// 🔹 PREENCHIMENTO AUTOMÁTICO DA PRESCRIÇÃO
// =====================================================
if (window.location.pathname.includes("prescricao.html")) {
  document.addEventListener("DOMContentLoaded", async function () {
    const params = new URLSearchParams(window.location.search);
    const docId = params.get("id");

    if (!docId) {
      alert("Documento não encontrado.");
      return;
    }

    const { data: documento, error } = await supabaseClient
      .from("prontuarios")
      .select("*")
      .eq("id", docId)
      .single();

    if (!documento || error) {
      alert("Documento inválido.");
      return;
    }

    const { data: paciente } = await supabaseClient.from("pacientes").select("*").eq("cpf", documento.paciente_cpf).single();

    // 👈 BUSCA PROFISSIONAL PELO ID
    const { data: prof } = await supabaseClient.from("profissionais").select("*").eq("id", documento.profissional_id).single();

    document.getElementById("nome").innerText = paciente?.nome || "-";
    let cpf = documento.paciente_cpf || "00000000000";
    cpf = cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");

    document.getElementById("cpf").innerText = cpf;
    let nasc = paciente?.nascimento
      ? paciente.nascimento.split('-').reverse().join('/')
      : "-";

    document.getElementById("nascimento").innerText = nasc;
    document.getElementById("atendimento").innerText = documento.data_hora;
    document.getElementById("prescricao").innerText = documento.texto;
    document.getElementById("profissional").innerText = prof?.nome || "-";
    document.getElementById("registro").innerText = prof?.registro || "-";

    let conselho = "Conselho Regional";
    let esp = (prof?.especialidade || "").toLowerCase();

    if (esp.includes("psic")) conselho = "CRP";
    else if (esp.includes("nutri")) conselho = "CRN";
    else if (esp.includes("fono")) conselho = "CRFa";

    document.getElementById("conselho").innerText = conselho;

    const baseUrl = window.location.origin;
    const linkValidacao = baseUrl + "/validar.html?id=" + documento.id;

    const qr = new QRious({
      element: document.getElementById("qrCode"),
      value: linkValidacao,
      size: 120
    });
  });
}

// =========================================================================
// 🔹 SISTEMA DE ENVIO 100% GRATUITO (VIA GOOGLE APPS SCRIPT)
// =========================================================================
// (Essa parte pode permanecer inalterada pois é uma comunicação HTTP via Fetch que não depende de BD)
const URL_GOOGLE_SCRIPT = "https://script.google.com/macros/s/AKfycbwDNlsXAHndlacz_zKL5_giNjXr68qzprAniosJfvSeBBMhpTzxVeD4q6W-im6MvxbCGA/exec";

window.enviarDocumentoAssinado = async function () {
  const fileInput = document.getElementById('uploadPdfEnvio');
  const btn = document.getElementById('btnEnviarPaciente');
  const paciente = typeof pacienteProntuarioAtual !== 'undefined' ? pacienteProntuarioAtual : null;

  if (!paciente || !paciente.email || paciente.email.trim() === "") {
    alert("⚠️ Não é possível enviar: Este paciente não possui um e-mail cadastrado no sistema.");
    return;
  }

  if (!fileInput.files || fileInput.files.length === 0) {
    alert("Nenhum arquivo selecionado.");
    return;
  }

  const file = fileInput.files[0];

  btn.innerHTML = "⏳ Enviando e-mail... Aguarde.";
  btn.disabled = true;

  const reader = new FileReader();

  reader.onload = async function () {
    try {
      const base64data = String(reader.result).split(',')[1] || String(reader.result);

      const { data: resultado, error } = await supabaseClient.functions.invoke(
        'enviar-documento-paciente',
        {
          body: {
            token: "INT_94xAqP7z_2026_PRIVATE",
            origin: window.location.origin,
            pdfBase64: base64data,
            email: paciente.email.trim(),
            nome: paciente.nome || "Paciente",
            nomeArquivo: file.name
          }
        }
      );

      if (error) {
        throw new Error(error.message || "Falha ao chamar a função no Supabase.");
      }

      if (!resultado || resultado.status === "erro") {
        throw new Error((resultado && resultado.mensagem) || "O servidor recusou o envio.");
      }

      alert(`✅ ENVIADO COM SUCESSO!\n\nO documento foi enviado para o(a) paciente: ${paciente.nome || "Paciente"}`);

      fileInput.value = "";
      document.getElementById("nome-arquivo-envio").innerText = "Nenhum arquivo selecionado";
      btn.innerHTML = "🚀 Enviar Diretamente ao Paciente";
      btn.disabled = true;
      btn.style.opacity = "0.6";
    } catch (error) {
      console.error("Erro no envio:", error);
      alert("❌ FALHA AO ENVIAR: " + error.message);
      btn.disabled = false;
      btn.innerHTML = "🚀 Tentar Novamente";
      btn.style.opacity = "1";
    }
  };

  reader.onerror = function () {
    alert("Erro na leitura do arquivo no seu computador.");
    btn.disabled = false;
    btn.innerHTML = "🚀 Tentar Novamente";
    btn.style.opacity = "1";
  };

  reader.readAsDataURL(file);
};

window.selecionarArquivoPDF = function (input) {
  const fileInput = input && input.files ? input : document.getElementById("uploadPdfEnvio");
  const nomeArquivoEl =
    document.getElementById("nome-arquivo-envio") ||
    document.getElementById("nomeArquivoPDF");
  const btnEnviar =
    document.getElementById("btnEnviarPaciente") ||
    document.getElementById("btnEnviarDocumento");

  if (!fileInput || !fileInput.files || !fileInput.files[0]) {
    if (nomeArquivoEl) nomeArquivoEl.innerText = "Nenhum arquivo selecionado";
    if (btnEnviar) {
      btnEnviar.disabled = true;
      btnEnviar.style.opacity = "0.6";
    }
    return;
  }

  const arquivo = fileInput.files[0];
  const ehPdf =
    arquivo.type === "application/pdf" ||
    arquivo.name.toLowerCase().endsWith(".pdf");

  if (!ehPdf) {
    alert("Por favor, envie apenas arquivos em formato PDF.");
    fileInput.value = "";
    if (nomeArquivoEl) nomeArquivoEl.innerText = "Nenhum arquivo selecionado";
    if (btnEnviar) {
      btnEnviar.disabled = true;
      btnEnviar.style.opacity = "0.6";
    }
    return;
  }

  if (nomeArquivoEl) {
    nomeArquivoEl.innerText = `📄 ${arquivo.name}`;
  }

  if (btnEnviar) {
    btnEnviar.disabled = false;
    btnEnviar.style.opacity = "1";
  }
};

window.soltarArquivoPDF = function (event) {
  event.preventDefault();
  const dropzone = event.currentTarget;
  if (dropzone) dropzone.style.background = "#f0f7f7";

  const files = event.dataTransfer && event.dataTransfer.files;
  if (!files || !files[0]) return;

  const fileInput = document.getElementById("uploadPdfEnvio");
  if (fileInput) {
    const dt = new DataTransfer();
    dt.items.add(files[0]);
    fileInput.files = dt.files;
    window.selecionarArquivoPDF(fileInput);
  }
};

/* =====================================================
   📁 SISTEMA DE EXAMES (CLOUDINARY + SUPABASE)
===================================================== */
// 1. Abre o modal e carrega a lista de médicos que o paciente tem consulta
window.abrirModalExames = async function () {
  const selectProf = document.getElementById("selectProfissionalExame");
  selectProf.innerHTML = '<option value="">⏳ Carregando profissionais...</option>';
  document.getElementById('modalExames').style.display = 'flex';

  const usuarioLogado = await getUsuarioLogado();
  if (!usuarioLogado) return;

  // Busca na agenda os médicos desse paciente
  const { data: consultas } = await supabaseClient
    .from("consultas")
    .select("profissional")
    .eq("paciente_cpf", usuarioLogado.cpf);

  if (consultas && consultas.length > 0) {
    // Tira os nomes duplicados (se ele marcou 2 vezes com o mesmo médico)
    const profsUnicos = [...new Set(consultas.map(c => c.profissional))];
    selectProf.innerHTML = '<option value="">Selecione o profissional...</option>';
    profsUnicos.forEach(prof => {
      selectProf.innerHTML += `<option value="${prof}">${prof}</option>`;
    });
  } else {
    selectProf.innerHTML = '<option value="">Nenhuma consulta encontrada.</option>';
  }
};

window.fecharModalExames = function () {
  document.getElementById('modalExames').style.display = 'none';
};

// 2. Faz o Upload e AGORA SALVA NO BANCO
window.salvarExamePaciente = async function () {
  const selectProf = document.getElementById("selectProfissionalExame");
  const profissionalEscolhido = selectProf.value;
  const inputArquivo = document.getElementById("arquivoExame");
  const arquivoSelecionado = inputArquivo.files[0];

  if (!profissionalEscolhido) {
    alert("Por favor, selecione para qual profissional deseja enviar o exame.");
    return;
  }

  if (!arquivoSelecionado) {
    alert("Por favor, selecione um arquivo primeiro.");
    return;
  }

  const usuarioLogado = await getUsuarioLogado();
  if (!usuarioLogado) return;

  const btnSalvar = document.getElementById("btnSalvarExame");
  btnSalvar.innerText = "⏳ Enviando...";
  btnSalvar.disabled = true;

  try {
    const extensao = arquivoSelecionado.name.split('.').pop();
    const nomeUnico = `exame_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${extensao}`;

    // Upload pro Storage
    const { data: uploadData, error: uploadError } = await window.supabaseClient
      .storage.from('exames').upload(nomeUnico, arquivoSelecionado, { cacheControl: '3600', upsert: false });

    if (uploadError) throw new Error("Falha no upload para o Supabase Storage.");

    const { data: urlData } = window.supabaseClient.storage.from('exames').getPublicUrl(nomeUnico);
    const linkDoExame = urlData.publicUrl;

    // Formata a data para o padrão YYYY-MM-DD que o banco de dados exige
    const dataHoje = new Date().toISOString().split('T')[0];

    // 👇 Inserindo com as colunas EXATAS do seu banco de dados 👇
    const { error: dbError } = await window.supabaseClient.from('exames_pacientes').insert({
      arquivo_url: linkDoExame,         // 👈 CORRIGIDO de "url"
      paciente_cpf: usuarioLogado.cpf,
      nome_arquivo: arquivoSelecionado.name,
      tipo_arquivo: arquivoSelecionado.type, // 👈 CORRIGIDO de "tipo"
      data_envio: dataHoje,
      profissional: profissionalEscolhido
    });

    if (dbError) throw dbError;

    alert("Exame enviado com sucesso para o profissional selecionado!");
    fecharModalExames();

  } catch (error) {
    console.error("ERRO:", error);
    alert("❌ Erro ao enviar. Verifique sua conexão e tente novamente.");
  } finally {
    btnSalvar.innerText = "📤 Enviar Exame";
    btnSalvar.disabled = false;
    inputArquivo.value = "";
  }
};

// 3. O Profissional puxa APENAS os exames mandados para ele (Atualizado com nomes do BD)
window.carregarExamesDoPaciente = async function (idpaciente_cpf) {
  const container = document.getElementById('listaExamesPaciente');
  if (!container) return;

  const profLogado = getProfissionalLogado();
  if (!profLogado) return;

  container.innerHTML = "<p style='font-size: 13px; color: #777;'>⏳ Buscando exames no servidor...</p>";

  // 👇 CORREÇÃO 1: Ordenando pela coluna "criado_em" igual ao seu banco
  const { data: examesDoPaciente, error } = await supabaseClient
    .from("exames_pacientes")
    .select("*")
    .eq("paciente_cpf", idpaciente_cpf)
    .eq("profissional", profLogado.nome)
    .order('criado_em', { ascending: false });

  if (error || !examesDoPaciente || examesDoPaciente.length === 0) {
    if (error) console.error("Erro ao puxar exames:", error); // Ajuda a rastrear qualquer erro no F12
    container.innerHTML = "<p style='font-size: 13px; color: #777;'>Nenhum exame anexado para você por este paciente.</p>";
    return;
  }

  container.innerHTML = "";

  examesDoPaciente.forEach(exame => {
    const div = document.createElement('div');
    div.style.cssText = "display: flex; justify-content: space-between; align-items: center; background: #fff; padding: 10px; border: 1px solid #ddd; border-radius: 5px; margin-bottom: 8px;";

    // 👇 CORREÇÃO 2: Lendo os dados com os nomes exatos das colunas da tabela 👇
    const icone = exame.tipo_arquivo && exame.tipo_arquivo.includes('pdf') ? '📄' : '🖼️';

    div.innerHTML = `
        <div>
            <strong style="color: #0F4C5C;">${icone} ${exame.nome_arquivo}</strong><br>
            <span style="font-size: 11px; color: #888;">Enviado em: ${exame.data_envio}</span>
        </div>
        <a href="${exame.arquivo_url}" target="_blank" style="background: #0F766E; color: white; padding: 6px 15px; text-decoration: none; border-radius: 4px; font-size: 12px; font-weight: bold; cursor: pointer;">📥 Abrir Exame</a>
    `;
    container.appendChild(div);
  });
};

/* =====================================================
   🗓️ LISTAGEM DE CONSULTAS DO PACIENTE (OTIMIZADA)
===================================================== */

window.mudarAbaConsultas = function (abaAtiva) {
  document.querySelectorAll('.tab-content-paciente').forEach(tab => tab.style.display = 'none');
  document.querySelectorAll('.btn-aba-paciente').forEach(btn => {
    btn.style.borderBottom = 'none';
    btn.style.color = '#777';
    btn.style.fontWeight = 'normal';
  });

  const tabElement = document.getElementById(abaAtiva);
  if (tabElement) tabElement.style.display = 'block';

  const btnAtivo = document.getElementById('btn-' + abaAtiva);
  if (btnAtivo) {
    btnAtivo.style.borderBottom = '3px solid #0F766E';
    btnAtivo.style.color = '#0F766E';
    btnAtivo.style.fontWeight = 'bold';
  }
};

window.mudarAbaConsultasProf = function (abaId) {
  window.abaProfissionalAtual = abaId;
  localStorage.setItem("abaProfissionalAtual", abaId);

  document.querySelectorAll(".tab-content-prof").forEach(tab => {
    tab.style.display = "none";
  });

  document.querySelectorAll(".btn-aba-prof").forEach(btn => {
    btn.style.borderBottom = "none";
    btn.style.color = "#777";
    btn.style.fontWeight = "normal";
  });

  const aba = document.getElementById(abaId);
  if (aba) aba.style.display = "block";

  const botao = document.getElementById("btn-" + abaId);
  if (botao) {
    botao.style.borderBottom = "3px solid #0F766E";
    botao.style.color = "#0F766E";
    botao.style.fontWeight = "bold";
  }
};

/* =====================================================
   📦 MOTOR DE REGRAS: PACOTES DE CONSULTA (CORRIGIDO)
===================================================== */
window.atualizarContadorPacote = async function () {
  const usuarioLogado = await getUsuarioLogado();
  if (!usuarioLogado) return;

  // Busca APENAS as sessões de pacote que ainda estão AGENDADAS (pendentes)
  const { data: sessoesAgendadas } = await supabaseClient
    .from("consultas")
    .select("id, data, hora")
    .eq("paciente_cpf", usuarioLogado.cpf)
    .eq("is_pacote", true)
    .eq("status_geral", "agendada");

  // Busca TODAS as sessões de pacote já realizadas/registradas para calcular a sessão atual
  const { data: todasSessoesPacote } = await supabaseClient
    .from("consultas")
    .select("id")
    .eq("paciente_cpf", usuarioLogado.cpf)
    .eq("is_pacote", true)
    .in("status_geral", ["agendada", "finalizada", "ausente"]);

  const painel = document.getElementById("painelStatusPacote");
  const txtSessao = document.getElementById("numSessao");
  const txtValidade = document.getElementById("txtValidadePacote");

  if (!painel) return;

  const total = todasSessoesPacote ? todasSessoesPacote.length : 0;
  const pendentes = sessoesAgendadas ? sessoesAgendadas.length : 0;

  // Só exibe o card de "Pacote Ativo" se houver consultas pendentes de pacote no futuro
  // E se o ciclo atual de 4 sessões ainda não tiver sido concluído
  if (pendentes > 0 && (total % 4 !== 0)) {
    let proximaSessao = (total % 4);
    if (proximaSessao === 0) proximaSessao = 4;

    painel.style.display = "block";
    if (txtSessao) txtSessao.innerText = proximaSessao;
    if (txtValidade) txtValidade.innerText = "Pacote em andamento";
  } else {
    // Se não há consultas pendentes de pacote ou o pacote foi concluído, oculta o card
    painel.style.display = "none";
  }
};

// AVISO DE TERMOS DO PACOTE
window.abrirTermosPacote = function () {
  const termosHtml = `
        <div id="modalTermosPacote" style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.8); z-index: 99999; display: flex; justify-content: center; align-items: center;">
            <div style="background: white; width: 90%; max-width: 500px; padding: 30px; border-radius: 12px; box-shadow: 0 10px 25px rgba(0,0,0,0.2);">
                <h2 style="color: #0F4C5C; margin-bottom: 15px; border-bottom: 2px solid #eee; padding-bottom: 10px;">📦 Regras do Pacote de Consultas</h2>
                <ul style="color: #444; font-size: 14px; line-height: 1.6; padding-left: 20px; margin-bottom: 25px;">
                    <li style="margin-bottom: 10px;"><strong>Especialidade:</strong> Válido APENAS para Psicologia e Fonoaudiologia.</li>
                    <li style="margin-bottom: 10px;"><strong>Fidelidade:</strong> As 4 consultas devem ser agendadas com o <strong>mesmo profissional</strong>.</li>
                    <li style="margin-bottom: 10px;"><strong>Prazo:</strong> Você tem até <strong>30 dias</strong> para realizar todas as consultas. Caso não conclua dentro desse período, as consultas não realizadas serão automaticamente perdidas.</li>
                    <li style="margin-bottom: 10px;"><strong>Cancelamento:</strong> O pacote poderá ser cancelado apenas até 24 horas antes da primeira consulta. Após esse prazo ou após a realização da primeira sessão, não será mais permitido o cancelamento.</li>
                    <li style="margin-bottom: 10px; color: #d9534f;"><strong>Atenção:</strong> Consultas de pacote <strong>NÃO podem ser reagendadas</strong>. O não comparecimento implicará na perda da sessão sem reembolso.</li>
                </ul>
                <div style="display: flex; gap: 15px;">
                    <button onclick="document.getElementById('modalTermosPacote').remove(); window.location.href='profissionais.html?tipo=pacote'" style="flex: 1; background: #0F766E; color: white; padding: 12px; border: none; border-radius: 6px; font-weight: bold; cursor: pointer;">✅ Continuar o agendamento</button>
                    <button onclick="document.getElementById('modalTermosPacote').remove()" style="flex: 1; background: #888; color: white; padding: 12px; border: none; border-radius: 6px; font-weight: bold; cursor: pointer;">❌ Não agendar</button>
                </div>
            </div>
        </div>
    `;
  document.body.insertAdjacentHTML('beforeend', termosHtml);
};

/* =====================================================
   📷 SISTEMA DE FOTO COM COMPRESSÃO E UPLOAD (SUPABASE)
===================================================== */

// 1. Função para comprimir a imagem no navegador antes de enviar
function comprimirImagem(arquivo, callback, errorCallback) {
  try {
    const leitor = new FileReader();
    leitor.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const tamanhoMaximo = 400;
        canvas.width = tamanhoMaximo;
        canvas.height = tamanhoMaximo;
        ctx.drawImage(img, 0, 0, tamanhoMaximo, tamanhoMaximo);

        canvas.toBlob((blob) => {
          if (blob) {
            callback(blob);
          } else {
            if (errorCallback) errorCallback("Erro ao comprimir imagem.");
          }
        }, 'image/jpeg', 0.8);
      };
      img.onerror = () => {
        if (errorCallback) errorCallback("O arquivo não é uma imagem válida.");
      };
      img.src = e.target.result;
    };
    leitor.readAsDataURL(arquivo);
  } catch (err) {
    if (errorCallback) errorCallback("Falha na leitura: " + err.message);
  }
}

// 2. Helper para fazer o upload do Blob gerado direto para o SUPABASE STORAGE
async function fazerUploadSupabase(blob, cpf) {
  const nomeArquivo = `${cpf}.jpg`;

  // Faz o upload substituindo o arquivo se ele já existir (upsert: true)
  const { data, error } = await supabaseClient
    .storage
    .from('fotos-perfil') // O nome exato do seu bucket
    .upload(nomeArquivo, blob, {
      cacheControl: '3600',
      upsert: true,
      contentType: 'image/jpeg'
    });

  if (error) {
    throw new Error("Erro no upload para o Supabase: " + error.message);
  }

  // Pega a URL pública
  const { data: urlData } = supabaseClient
    .storage
    .from('fotos-perfil')
    .getPublicUrl(nomeArquivo);

  // Adicionamos um timestamp "?t=..." no final para forçar o navegador a não usar o cache antigo
  return urlData.publicUrl + "?t=" + new Date().getTime();
}

// 3. Função de clique direto na foto da Sidebar
window.atualizarFotoPerfil = async function (inputElement) {
  if (!inputElement || !inputElement.files || inputElement.files.length === 0) return;

  const arquivo = inputElement.files[0];
  const usuarioLogado = await getUsuarioLogado();

  if (!usuarioLogado) {
    alert("Sessão expirada. Faça login novamente.");
    return;
  }

  const fotoSidebar = document.getElementById("fotoPerfilSidebar");
  const urlOriginal = fotoSidebar ? fotoSidebar.src : "";
  if (fotoSidebar) fotoSidebar.style.opacity = "0.5";

  comprimirImagem(
    arquivo,
    async (blobComprimido) => {
      try {
        // Sobe para o Supabase Storage
        const urlFotoSupabase = await fazerUploadSupabase(blobComprimido, usuarioLogado.cpf);

        // Atualiza a URL na tabela de pacientes
        const { error } = await supabaseClient
          .from("pacientes")
          .update({ foto_perfil_url: urlFotoSupabase })
          .eq("cpf", usuarioLogado.cpf); // Corrigido para cpf, dependendo do que estiver na sua tabela. Se for paciente_cpf, mude aqui.

        if (error) throw error;

        // Atualiza a tela
        if (fotoSidebar) {
          fotoSidebar.src = urlFotoSupabase;
          fotoSidebar.style.opacity = "1";
        }
        alert("✅ Foto de perfil atualizada com sucesso!");

      } catch (err) {
        console.error("Erro no upload:", err);
        alert("❌ Erro ao salvar a foto. Tente novamente.");
        if (fotoSidebar) {
          fotoSidebar.src = urlOriginal;
          fotoSidebar.style.opacity = "1";
        }
      }
    },
    (erroMsg) => {
      alert("❌ " + erroMsg);
      if (fotoSidebar) fotoSidebar.style.opacity = "1";
    }
  );
};

// 4. Função do Modal Obrigatório ("Ação Necessária")
window.salvarFotoPendente = async function () {
  const input = document.getElementById("fotoAtualizacao");

  if (!input || !input.files || input.files.length === 0) {
    alert("Selecione uma foto do seu rosto.");
    return;
  }

  const arquivo = input.files[0];
  const tiposPermitidos = ["image/jpeg", "image/png", "image/webp"];

  if (!tiposPermitidos.includes(arquivo.type)) {
    alert("Formato inválido. Use JPG, PNG ou WEBP.");
    return;
  }

  if (arquivo.size > 10 * 1024 * 1024) {
    alert("Imagem muito grande. O limite é 10MB.");
    return;
  }

  const usuarioLogado = await getUsuarioLogado();
  if (!usuarioLogado) {
    alert("Sessão expirada.");
    return;
  }

  const btnSalvar = document.querySelector("#modalFaltaFoto button");
  const textoOriginalBtn = btnSalvar ? btnSalvar.innerText : "Salvar";
  if (btnSalvar) {
    btnSalvar.innerText = "⏳ Processando...";
    btnSalvar.disabled = true;
  }

  comprimirImagem(
    arquivo,
    async (blobComprimido) => {
      try {
        // Sobe para o Supabase Storage
        const urlFotoSupabase = await fazerUploadSupabase(blobComprimido, usuarioLogado.cpf);

        // Atualiza o banco de dados (Tabela pacientes)
        const { error } = await supabaseClient
          .from("pacientes")
          .update({ foto_perfil_url: urlFotoSupabase })
          .eq("cpf", usuarioLogado.cpf);

        if (error) throw error;

        // Atualiza a UI e fecha o modal
        const fotoSidebar = document.getElementById("fotoPerfilSidebar");
        if (fotoSidebar) fotoSidebar.src = urlFotoSupabase;

        const modal = document.getElementById("modalFaltaFoto");
        if (modal) modal.remove();

        alert("✅ Foto salva com sucesso! Agora você pode agendar suas consultas.");

      } catch (err) {
        console.error(err);
        alert("Erro ao enviar a foto para o servidor.");
        if (btnSalvar) {
          btnSalvar.innerText = textoOriginalBtn;
          btnSalvar.disabled = false;
        }
      }
    },
    (erroMsg) => {
      alert("Erro: " + erroMsg);
      if (btnSalvar) {
        btnSalvar.innerText = textoOriginalBtn;
        btnSalvar.disabled = false;
      }
    }
  );
};

// =========================================
// CARREGAR FILTRO LENDO A URL DA HOME
// =========================================
document.addEventListener("DOMContentLoaded", function () {
  if (window.location.pathname.includes("profissionais")) {
    setTimeout(() => {
      if (typeof window.mostrarEspecialidade === "function") {

        // Lê o que veio no final do link (ex: ?esp=nutricao)
        const urlParams = new URLSearchParams(window.location.search);
        const espDaUrl = urlParams.get('esp');

        if (espDaUrl) {
          // Se o paciente veio clicando na Home
          window.mostrarEspecialidade(espDaUrl);
        } else {
          // Se ele entrou na página de outra forma, abre Psicologia por padrão
          window.mostrarEspecialidade('psicologia');
        }
      }
    }, 200);
  }
});

/* =====================================================
   🔹 FUNÇÃO DE ABRIR MODAL DE CANCELAMENTO
===================================================== */

// =====================================================
// 💰 PAINEL ADMIN: FINANCEIRO E CONSULTAS (Com alteração de status e data/hora)
// =====================================================
window.renderizarAdminFinanceiro = async function () {
  await window.carregarProfissionaisFiltroFinanceiro();
  await window.carregarHistoricoFinanceiroAdmin();
};

// Preenche o select de profissionais do filtro financeiro (só na primeira vez)
window.carregarProfissionaisFiltroFinanceiro = async function () {
  const select = document.getElementById("filtroProfissionalFinanceiro");
  if (!select || select.dataset.carregado === "1") return;

  const { data: profissionais, error } = await window.supabaseClient
    .from("profissionais")
    .select("nome")
    .order("nome", { ascending: true });

  if (error || !profissionais) {
    console.error("Erro ao carregar profissionais do filtro:", error);
    return;
  }

  const selecionado = select.value;
  select.innerHTML = "";
  select.add(new Option("Todos os profissionais", ""));
  [...new Set(profissionais.map(p => p.nome).filter(Boolean))].forEach(nome => {
    select.add(new Option(nome, nome));
  });
  select.value = selecionado;
  select.dataset.carregado = "1";
};

// Limpa todos os filtros da aba Financeiro e recarrega a lista
window.limparFiltrosFinanceiroAdmin = function () {
  document.getElementById("filtroDataFinanceiro").value = "recente";
  document.getElementById("filtroStatusFinanceiro").value = "";
  document.getElementById("filtroProfissionalFinanceiro").value = "";

  const inputInicio = document.getElementById("filtroDataInicioFinanceiro");
  const inputFim = document.getElementById("filtroDataFimFinanceiro");
  if (inputInicio) inputInicio.value = "";
  if (inputFim) inputFim.value = "";

  window.carregarHistoricoFinanceiroAdmin();
};

// Função para processar a alteração e salvar o histórico detalhado no Supabase
window.alterarStatusFinanceiroAdmin = async function (consultaId) {
  const selectElement = document.getElementById(`status_${consultaId}`);
  if (!selectElement) return;

  const novoStatus = selectElement.value;
  const agoraISO = new Date().toISOString();

  const btnSalvar = event.target;
  let textoOriginal = btnSalvar.innerText;
  btnSalvar.innerText = "⏳ Salvando...";
  btnSalvar.disabled = true;

  try {
    // 1. Busca a consulta atual para acumular no histórico de alterações
    const { data: consultaAtual } = await window.supabaseClient
      .from("consultas")
      .select("historico_alteracoes, atualizado_em")
      .eq("id", consultaId)
      .single();

    let historico = [];
    if (consultaAtual && consultaAtual.historico_alteracoes) {
      try {
        historico = typeof consultaAtual.historico_alteracoes === 'string'
          ? JSON.parse(consultaAtual.historico_alteracoes)
          : consultaAtual.historico_alteracoes;
      } catch (e) {
        historico = [];
      }
    }

    // Migração de compatibilidade caso haja alteração anterior simples
    if (historico.length === 0 && consultaAtual && consultaAtual.atualizado_em) {
      historico.push({
        data: consultaAtual.atualizado_em,
        autor: "Painel do Administrador (Sistema)",
        status: "Atualização anterior"
      });
    }

    // Identifica o admin logado
    const adminUser = localStorage.getItem("adminUsuario") || "Administrador Geral";
    const autorAlteracao = `Painel do Administrador (Login: ${adminUser})`;

    // Adiciona a nova alteração na lista
    historico.push({
      data: agoraISO,
      autor: autorAlteracao,
      status: novoStatus
    });

    // 2. Atualiza no Supabase
    const { error } = await window.supabaseClient
      .from("consultas")
      .update({
        status_geral: novoStatus,
        atualizado_em: agoraISO,
        historico_alteracoes: JSON.stringify(historico)
      })
      .eq("id", consultaId);

    if (error) {
      // Fallback caso a coluna historico_alteracoes não exista na tabela do Supabase
      const { error: errFallback } = await window.supabaseClient
        .from("consultas")
        .update({
          status_geral: novoStatus,
          atualizado_em: agoraISO
        })
        .eq("id", consultaId);

      if (errFallback) throw errFallback;
    }

    alert("✅ Status e histórico de alterações salvos com sucesso!");
    window.renderizarAdminFinanceiro();
  } catch (err) {
    console.error("Erro ao atualizar status:", err);
    alert("❌ Erro ao atualizar o status da consulta.");
    btnSalvar.innerText = textoOriginal;
    btnSalvar.disabled = false;
  }
};

// Abre o modal com a lista cronológica de alterações
window.abrirHistoricoAlteracoes = async function (consultaId) {
  const { data: consulta, error } = await window.supabaseClient
    .from("consultas")
    .select("historico_alteracoes, atualizado_em")
    .eq("id", consultaId)
    .single();

  if (error || !consulta) {
    alert("Não foi possível carregar o histórico.");
    return;
  }

  let historico = [];
  if (consulta.historico_alteracoes) {
    try {
      historico = typeof consulta.historico_alteracoes === 'string'
        ? JSON.parse(consulta.historico_alteracoes)
        : consulta.historico_alteracoes;
    } catch (e) {
      historico = [];
    }
  }

  if (historico.length === 0 && consulta.atualizado_em) {
    historico.push({
      data: consulta.atualizado_em,
      autor: "Painel do Administrador (Sistema)",
      status: "Modificação registrada"
    });
  }

  const modalAntigo = document.getElementById("modalHistoricoAlteracoes");
  if (modalAntigo) modalAntigo.remove();

  let listaHtml = "";
  if (historico.length === 0) {
    listaHtml = "<p style='color: #777; text-align: center; padding: 20px;'>Nenhuma alteração registrada para esta consulta.</p>";
  } else {
    // Ordena do mais recente para o mais antigo
    historico.sort((a, b) => new Date(b.data) - new Date(a.data));

    historico.forEach(h => {
      let dataObj = new Date(h.data);
      let dataFmt = !isNaN(dataObj.getTime())
        ? dataObj.toLocaleDateString('pt-BR') + " às " + dataObj.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : h.data;

      listaHtml += `
        <div style="background: #f4f9f9; padding: 12px 15px; border-radius: 6px; border-left: 4px solid #0F766E; margin-bottom: 10px;">
          <p style="font-size: 13px; color: #333; margin-bottom: 4px;"><strong>👤 Alterado por:</strong> ${escaparHTML(h.autor)}</p>
          <p style="font-size: 13px; color: #555; margin-bottom: 4px;"><strong>📌 Status definido:</strong> ${escaparHTML(h.status || 'N/A')}</p>
          <p style="font-size: 12px; color: #888; margin: 0;">🕒 <strong>Data e Horário:</strong> ${dataFmt}</p>
        </div>
      `;
    });
  }

  const modalHtml = `
    <div id="modalHistoricoAlteracoes" style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.7); z-index: 99999; display: flex; justify-content: center; align-items: center;">
      <div style="background: white; padding: 25px; border-radius: 10px; width: 90%; max-width: 500px; max-height: 80vh; overflow-y: auto; position: relative; text-align: left;">
        <button onclick="document.getElementById('modalHistoricoAlteracoes').remove()" style="position: absolute; right: 20px; top: 20px; background: none; border: none; font-size: 20px; cursor: pointer; color: #888; font-weight: bold;">✖</button>
        <h3 style="color: #0F4C5C; margin-bottom: 15px; border-bottom: 2px solid #eee; padding-bottom: 10px;">🕒 Histórico de Alterações</h3>
        <div style="margin-top: 15px;">
          ${listaHtml}
        </div>
        <button onclick="document.getElementById('modalHistoricoAlteracoes').remove()" class="btn-primary" style="width: 100%; margin-top: 20px;">Fechar</button>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML('beforeend', modalHtml);
};

// =====================================================
// 🔍 SISTEMA DE FILTRO AVANÇADO E PERÍODOS (NOVO)
// =====================================================

window.datasConsultasAdminCache = []; // Variável global para não sobrecarregar o banco de dados

// 1. Alternar visualização entre "Data Específica" e "Filtrar por Período"
window.alternarTipoFiltroData = function () {
  const tipo = document.getElementById("tipoFiltroData").value;
  const divEspecifica = document.getElementById("containerDataEspecifica");
  const divPeriodo = document.getElementById("containerDataPeriodo");

  if (tipo === 'especifica') {
    divEspecifica.style.display = "block";
    divPeriodo.style.display = "none";
  } else {
    divEspecifica.style.display = "none";
    divPeriodo.style.display = "flex";
    window.carregarDatasFiltroPeriodo(); // Inicia a mágica de buscar anos disponíveis
  }
}

// 2. Busca no Supabase as datas e carrega a caixinha de "Anos"
window.carregarDatasFiltroPeriodo = async function () {
  const prof = document.getElementById("filtroAdminProf").value;
  let query = window.supabaseClient.from("consultas").select("data");

  if (prof) query = query.eq("profissional", prof);

  const { data } = await query;
  if (data) {
    // Salva as datas na memória para organizar
    window.datasConsultasAdminCache = data.map(d => d.data).filter(d => d);
    window.atualizarAnosPeriodo();
  }
}

// 3. Pega as datas salvas e preenche a lista de Anos
window.atualizarAnosPeriodo = function () {
  const selectAno = document.getElementById("filtroAno");
  if (!selectAno) return;

  // Filtra para mostrar apenas os anos únicos (sem repetição) e em ordem decrescente
  const anos = [...new Set(window.datasConsultasAdminCache.map(d => d.split('-')[0]))].sort((a, b) => b - a);

  selectAno.innerHTML = '<option value="">Ano</option>';
  anos.forEach(ano => {
    selectAno.innerHTML += `<option value="${ano}">${ano}</option>`;
  });

  document.getElementById("filtroMes").innerHTML = '<option value="">Mês</option>';
  document.getElementById("filtroDia").innerHTML = '<option value="">Dia</option>';
}

// 4. Ao escolher um Ano, preenche a lista de Meses em que ele trabalhou
window.atualizarMesesPeriodo = function () {
  const ano = document.getElementById("filtroAno").value;
  const selectMes = document.getElementById("filtroMes");

  if (!ano) {
    selectMes.innerHTML = '<option value="">Mês</option>';
    document.getElementById("filtroDia").innerHTML = '<option value="">Dia</option>';
    return;
  }

  const datasDoAno = window.datasConsultasAdminCache.filter(d => d.startsWith(ano));
  const meses = [...new Set(datasDoAno.map(d => d.split('-')[1]))].sort(); // Mêses únicos

  const nomesMeses = { "01": "Janeiro", "02": "Fevereiro", "03": "Março", "04": "Abril", "05": "Maio", "06": "Junho", "07": "Julho", "08": "Agosto", "09": "Setembro", "10": "Outubro", "11": "Novembro", "12": "Dezembro" };

  selectMes.innerHTML = '<option value="">Mês</option>';
  meses.forEach(mes => {
    selectMes.innerHTML += `<option value="${mes}">${nomesMeses[mes] || mes}</option>`;
  });

  document.getElementById("filtroDia").innerHTML = '<option value="">Dia</option>';
}

// 5. Ao escolher um Mês, preenche os Dias específicos
window.atualizarDiasPeriodo = function () {
  const ano = document.getElementById("filtroAno").value;
  const mes = document.getElementById("filtroMes").value;
  const selectDia = document.getElementById("filtroDia");

  if (!ano || !mes) {
    selectDia.innerHTML = '<option value="">Dia</option>';
    return;
  }

  const prefixo = `${ano}-${mes}`;
  const datasDoMes = window.datasConsultasAdminCache.filter(d => d.startsWith(prefixo));
  const dias = [...new Set(datasDoMes.map(d => d.split('-')[2]))].sort(); // Dias únicos

  selectDia.innerHTML = '<option value="">Dia</option>';
  dias.forEach(dia => {
    selectDia.innerHTML += `<option value="${dia}">${dia}</option>`;
  });
}

// 6. Carrega os profissionais no select principal
window.carregarFiltroProfissionaisAdmin = async function () {
  const select = document.getElementById("filtroAdminProf");
  if (!select) return;

  const { data: profissionais } = await window.supabaseClient.from("profissionais").select("nome");
  if (profissionais) {
    select.innerHTML = '<option value="">Todos os profissionais</option>';
    profissionais.forEach(p => {
      select.innerHTML += `<option value="${p.nome}">${p.nome}</option>`;
    });
  }

  // GATILHO INTELIGENTE: Se o Admin mudar o nome do profissional e estiver na aba de "Período",
  // ele atualiza o calendário imediatamente para mostrar as datas daquele médico específico.
  select.addEventListener('change', function () {
    if (document.getElementById("tipoFiltroData").value === 'periodo') {
      window.carregarDatasFiltroPeriodo();
    }
  });
}

// Inicializador da página
const renderizarOriginal = window.renderizarAdminVisaoGeral;
window.renderizarAdminVisaoGeral = async function () {
  if (renderizarOriginal) await renderizarOriginal();
  await window.carregarFiltroProfissionaisAdmin();
}

// 7. Busca e renderiza os resultados (Com o select de status e botão de salvar ativos após o filtro)
window.buscarFiltroConsultasAdmin = async function () {
  const prof = document.getElementById("filtroAdminProf").value;
  const status = document.getElementById("filtroAdminStatus").value;
  const tipoData = document.getElementById("tipoFiltroData").value;
  const resultadosDiv = document.getElementById("resultadosFiltroAdmin");

  if (!resultadosDiv) return;
  resultadosDiv.innerHTML = "<p style='color: #666; background: #fff; padding: 20px; border-radius: 8px; text-align: center;'>⏳ Buscando consultas...</p>";

  let query = window.supabaseClient.from("consultas")
    .select("*")
    .order('data', { ascending: false })
    .order('hora', { ascending: false });

  // Aplica filtros básicos
  if (prof) query = query.eq("profissional", prof);
  if (status) query = query.eq("status_geral", status);

  // Aplica o filtro de DATA ou PERÍODO
  if (tipoData === 'especifica') {
    const dataConsulta = document.getElementById("filtroAdminData").value;
    if (dataConsulta) query = query.eq("data", dataConsulta);
  } else {
    const ano = document.getElementById("filtroAno").value;
    const mes = document.getElementById("filtroMes").value;
    const dia = document.getElementById("filtroDia").value;

    if (ano && mes && dia) {
      query = query.eq("data", `${ano}-${mes}-${dia}`);
    } else if (ano && mes) {
      let ultimoDia = new Date(parseInt(ano), parseInt(mes), 0).getDate();
      query = query.gte("data", `${ano}-${mes}-01`).lte("data", `${ano}-${mes}-${ultimoDia}`);
    } else if (ano) {
      query = query.gte("data", `${ano}-01-01`).lte("data", `${ano}-12-31`);
    }
  }

  const { data: consultas, error } = await query;

  if (error) {
    resultadosDiv.innerHTML = `<p style="color: #d9534f; background: #fff; padding: 20px; border-radius: 8px;">Erro ao buscar dados: ${error.message}</p>`;
    return;
  }

  if (!consultas || consultas.length === 0) {
    resultadosDiv.innerHTML = `<p style="color: #777; background: #fff; padding: 20px; border-radius: 8px; border: 1px solid #ddd; text-align: center;">Nenhuma consulta encontrada com as opções selecionadas.</p>`;
    return;
  }

  const { data: pacientes } = await window.supabaseClient.from("pacientes").select("cpf, nome");

  resultadosDiv.innerHTML = `<p style="color: #0F4C5C; font-weight: bold; margin-bottom: 5px;">${consultas.length} consulta(s) encontrada(s):</p>`;

  consultas.forEach(consulta => {
    let paciente = pacientes ? pacientes.find(p => String(p.cpf).replace(/\D/g, "") === String(consulta.paciente_cpf).replace(/\D/g, "")) : null;
    let nomePac = paciente ? paciente.nome : "Paciente não identificado";

    let dataFormatada = "--/--/----";
    if (consulta.data) {
      let [ano, mes, dia] = consulta.data.split('-');
      dataFormatada = `${dia}/${mes}/${ano}`;
    }

    // Formata a data e hora da última alteração
    let dataAtualizacaoTexto = "Não alterado recentemente";
    if (consulta.atualizado_em) {
      let dataObj = new Date(consulta.atualizado_em);
      let diaAt = String(dataObj.getDate()).padStart(2, '0');
      let mesAt = String(dataObj.getMonth() + 1).padStart(2, '0');
      let anoAt = dataObj.getFullYear();
      let horaAt = String(dataObj.getHours()).padStart(2, '0');
      let minAt = String(dataObj.getMinutes()).padStart(2, '0');
      dataAtualizacaoTexto = `${diaAt}/${mesAt}/${anoAt} às ${horaAt}:${minAt}`;
    }

    // Renderiza o card contendo o select de status e o botão de salvar, igualzinho ao painel principal
    resultadosDiv.innerHTML += `
      <div style="background: white; padding: 15px 20px; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; box-shadow: 0 2px 5px rgba(0,0,0,0.05); border: 1px solid #eee; margin-bottom: 12px;">
        <div>
          <h4 style="font-size: 15px; color: #0F4C5C; margin-bottom: 4px;">📅 ${dataFormatada} às ${consulta.hora ? consulta.hora.substring(0, 5) : '--:--'}</h4>
          <p style="font-size: 13px; color: #555; margin-bottom: 2px;"><strong>Profissional:</strong> ${escaparHTML(consulta.profissional)}</p>
          <p style="font-size: 13px; color: #555; margin-bottom: 5px;"><strong>Paciente:</strong> ${escaparHTML(nomePac)} (CPF: ${consulta.paciente_cpf})</p>
          <p style="font-size: 11px; color: #0F766E; margin: 0; cursor: pointer; text-decoration: underline;" title="Clique para ver o histórico detalhado" onclick="abrirHistoricoAlteracoes('${consulta.id}')">
            🕒 <strong>Última alteração:</strong> ${dataAtualizacaoTexto} (Ver histórico)
          </p>
        </div>
        
        <div style="display: flex; flex-direction: column; gap: 8px; align-items: flex-end;">
          <select id="status_${consulta.id}" style="padding: 6px 10px; border-radius: 4px; border: 1px solid #ccc; font-size: 12px; font-weight: bold; background: #f9f9f9; cursor: pointer;">
            <option value="agendada" ${consulta.status_geral === 'agendada' ? 'selected' : ''}>AGENDADA</option>
            <option value="finalizada" ${consulta.status_geral === 'finalizada' ? 'selected' : ''}>CONCLUÍDA</option>
            <option value="ausente" ${consulta.status_geral === 'ausente' ? 'selected' : ''}>PACIENTE FALTOU</option>
            <option value="cancelada_reembolso" ${consulta.status_geral === 'cancelada_reembolso' ? 'selected' : ''}>CANCELADA - REEMBOLSAR</option>
            <option value="cancelada_reembolsada" ${consulta.status_geral === 'cancelada_reembolsada' ? 'selected' : ''}>CANCELADA / REEMBOLSADA</option>
            <option value="pendente_pagamento" ${consulta.status_geral === 'pendente_pagamento' ? 'selected' : ''}>AGUARDANDO PAGAMENTO</option>
            <option value="cancelada" ${consulta.status_geral === 'cancelada' ? 'selected' : ''}>CANCELADA</option>
            <option value="repasse_concluido" ${consulta.status_geral === 'repasse_concluido' ? 'selected' : ''}>REPASSE CONCLUÍDO</option>
          </select>

          <button onclick="alterarStatusFinanceiroAdmin('${consulta.id}')" style="background: #0F766E; color: white; border: none; padding: 6px 12px; border-radius: 4px; font-size: 12px; font-weight: bold; cursor: pointer;">
            💾 Salvar Status
          </button>
        </div>
      </div>
    `;
  });
};

// Função auxiliar exclusiva para salvar o status alterado através da busca filtrada
window.alterarStatusFiltroAdmin = async function (consultaId) {
  const selectElement = document.getElementById(`status_filtro_${consultaId}`);
  if (!selectElement) return;

  const novoStatus = selectElement.value;
  const agoraISO = new Date().toISOString();

  const btnSalvar = event.target;
  let textoOriginal = btnSalvar.innerText;
  btnSalvar.innerText = "⏳ Salvando...";
  btnSalvar.disabled = true;

  try {
    const { data: consultaAtual } = await window.supabaseClient
      .from("consultas")
      .select("historico_alteracoes, atualizado_em")
      .eq("id", consultaId)
      .single();

    let historico = [];
    if (consultaAtual && consultaAtual.historico_alteracoes) {
      try {
        historico = typeof consultaAtual.historico_alteracoes === 'string'
          ? JSON.parse(consultaAtual.historico_alteracoes)
          : consultaAtual.historico_alteracoes;
      } catch (e) {
        historico = [];
      }
    }

    const adminUser = localStorage.getItem("adminUsuario") || "Administrador Geral";
    const autorAlteracao = `Painel do Administrador (Login: ${adminUser})`;

    historico.push({
      data: agoraISO,
      autor: autorAlteracao,
      status: novoStatus
    });

    const { error } = await window.supabaseClient
      .from("consultas")
      .update({
        status_geral: novoStatus,
        atualizado_em: agoraISO,
        historico_alteracoes: JSON.stringify(historico)
      })
      .eq("id", consultaId);

    if (error) {
      const { error: errFallback } = await window.supabaseClient
        .from("consultas")
        .update({
          status_geral: novoStatus,
          atualizado_em: agoraISO
        })
        .eq("id", consultaId);

      if (errFallback) throw errFallback;
    }

    alert("✅ Status atualizado com sucesso!");
    window.buscarFiltroConsultasAdmin(); // Reexecuta o filtro mantendo a tela atualizada
  } catch (err) {
    console.error("Erro ao atualizar status:", err);
    alert("❌ Erro ao atualizar o status da consulta.");
    btnSalvar.innerText = textoOriginal;
    btnSalvar.disabled = false;
  }
};

// 8. Limpa o filtro da tela
window.limparFiltroConsultasAdmin = function () {
  document.getElementById("filtroAdminProf").value = "";
  document.getElementById("filtroAdminStatus").value = "";
  document.getElementById("tipoFiltroData").value = "especifica"; // Volta para o padrão
  document.getElementById("filtroAdminData").value = "";
  window.alternarTipoFiltroData(); // Restaura o visual

  document.getElementById("filtroAno").value = "";
  document.getElementById("filtroMes").innerHTML = '<option value="">Mês</option>';
  document.getElementById("filtroDia").innerHTML = '<option value="">Dia</option>';

  document.getElementById("resultadosFiltroAdmin").innerHTML = "";
}

/* =====================================================
   🔹 MÁSCARAS DE CPF E CEP (CADASTRO DE PACIENTE)
===================================================== */
document.addEventListener("DOMContentLoaded", function () {
  // Ajuste os seletores abaixo caso os IDs no seu HTML sejam diferentes (ex: #cpf, #cep)
  const inputCpf = document.querySelector("#cpf") || document.querySelector("#cpfCadastro");
  const inputCep = document.querySelector("#cep") || document.querySelector("#cepCadastro");

  // 1. Formatação automática do CPF (Ex: 123.456.789-00)
  if (inputCpf) {
    inputCpf.addEventListener("input", function () {
      let valor = this.value.replace(/\D/g, "").substring(0, 11);
      if (valor.length > 9) {
        valor = valor.replace(/(\d{3})(\d{3})(\d{3})(\d{0,2})/, "$1.$2.$3-$4");
      } else if (valor.length > 6) {
        valor = valor.replace(/(\d{3})(\d{3})(\d{0,3})/, "$1.$2.$3");
      } else if (valor.length > 3) {
        valor = valor.replace(/(\d{3})(\d{0,3})/, "$1.$2");
      }
      this.value = valor;
    });
  }

  // 2. Formatação automática do CEP e busca via ViaCEP
  if (inputCep) {
    inputCep.addEventListener("input", function () {
      let v = this.value.replace(/\D/g, "").substring(0, 8);
      if (v.length > 5) {
        v = v.replace(/^(\d{5})(\d)/, "$1-$2");
      }
      this.value = v;
    });

    inputCep.addEventListener("blur", function () {
      let cepVal = this.value.replace(/\D/g, "");
      if (cepVal.length === 8) {
        fetch(`https://viacep.com.br/ws/${cepVal}/json/`)
          .then(res => res.json())
          .then(data => {
            if (!data.erro) {
              // Preenche os campos de endereço automaticamente
              if (document.getElementById("rua")) document.getElementById("rua").value = data.logradouro || "";
              if (document.getElementById("bairro")) document.getElementById("bairro").value = data.bairro || "";
              if (document.getElementById("cidade")) document.getElementById("cidade").value = data.localidade || "";
              if (document.getElementById("uf")) document.getElementById("uf").value = data.uf || "";

              // Joga o foco para o campo de número da casa
              if (document.getElementById("numero")) document.getElementById("numero").focus();
            } else {
              alert("CEP não encontrado! Verifique o número digitado.");
            }
          })
          .catch(err => console.error("Erro ao buscar CEP:", err));
      }
    });
  }
});

/* =====================================================
   🔹 CADASTRO DE PACIENTE (SUPABASE AUTH + BANCO DE DADOS)
===================================================== */
document.addEventListener("DOMContentLoaded", function () {
  const cadastroForm = document.getElementById("cadastroForm");

  if (cadastroForm) {
    cadastroForm.addEventListener("submit", async function (e) {
      e.preventDefault();

      const nome = document.getElementById("nome").value.trim();
      const cpf = document.getElementById("cpfCadastro").value.replace(/\D/g, "");
      const nascimento = document.getElementById("nascimento").value;
      const email = document.getElementById("emailCadastro").value.trim().toLowerCase();
      const senha = document.getElementById("senhaCadastro").value;
      const cep = document.getElementById("cep").value.trim();
      const rua = document.getElementById("rua").value.trim();
      const numero = document.getElementById("numero").value.trim();
      const complemento = document.getElementById("complemento").value.trim();
      const bairro = document.getElementById("bairro").value.trim();
      const cidade = document.getElementById("cidade").value.trim();
      const uf = document.getElementById("uf").value.trim().toUpperCase();
      const fileInput = document.getElementById("fotoSelfieCadastro");

      try {
        // Impede cadastro com CPF já existente (antes de criar o acesso)
        const { data: cpfExistente, error: cpfError } = await window.supabaseClient
          .from('pacientes')
          .select('cpf')
          .eq('cpf', cpf)
          .maybeSingle();

        if (cpfError) {
          alert("Não foi possível verificar o CPF. Tente novamente.");
          return;
        }
        if (cpfExistente) {
          alert("Este CPF já está cadastrado. Faça login ou recupere a senha.");
          return;
        }

        // Encerra qualquer sessão aberta neste navegador
        await window.supabaseClient.auth.signOut();

        // 1. Cria a conta no Supabase Auth
        const { data: authData, error: authError } = await window.supabaseClient.auth.signUp({
          email: `paciente-${cpf}@${DOMINIO_LOGIN}`,
          password: senha,
          options: { data: { email_contato: email } }
        });

        if (authError) {
          alert("Erro ao criar conta de acesso: " + authError.message);
          return;
        }

        // Se o CPF já tem acesso, o Supabase pode responder sem erro,
        // com um usuário sem identidades. Nesse caso, não grava o paciente.
        if (!authData?.user || authData.user.identities?.length === 0) {
          alert("Este CPF já possui acesso. Faça login ou recupere a senha.");
          return;
        }
        const authUserId = authData.user.id;

        let fotoUrl = "";

        // 2. Upload da selfie no Storage
        if (fileInput && fileInput.files.length > 0) {
          const arquivo = fileInput.files[0];
          const nomeArquivo = `selfie_${cpf}_${Date.now()}.jpg`;

          const { error: uploadError } = await window.supabaseClient.storage
            .from('fotos-perfil')
            .upload(nomeArquivo, arquivo);

          if (!uploadError) {
            const { data: urlData } = window.supabaseClient.storage
              .from('fotos-perfil')
              .getPublicUrl(nomeArquivo);
            fotoUrl = urlData.publicUrl;
          }
        }

        // 3. Salva os dados do paciente INCLUINDO o auth_id
        const { error: dbError } = await window.supabaseClient
          .from('pacientes')
          .insert([{
            auth_id: authUserId, // 👈 VINCULA O ID DA AUTENTICAÇÃO AQUI
            nome: nome,
            cpf: cpf,
            nascimento: nascimento,
            email: email,
            cep: cep,
            rua: rua,
            numero: numero,
            complemento: complemento,
            bairro: bairro,
            cidade: cidade,
            uf: uf,
            foto_perfil_url: fotoUrl
          }]);

        if (dbError) {
          alert("Erro ao salvar dados do paciente no banco: " + dbError.message);
          return;
        }

        await window.supabaseClient.auth.signOut();
        alert("✅ Cadastro realizado com sucesso! Faça login para continuar.");
        window.location.reload();

      } catch (err) {
        console.error("Erro no cadastro:", err);
        alert("Ocorreu um erro inesperado durante o cadastro.");
      }
    });
  }
});

/* =====================================================
   🔹 HISTÓRICO FINANCEIRO ADMINISTRATIVO
===================================================== */
let reqFinanceiroAdmin = 0; // evita que uma resposta antiga sobrescreva uma mais nova

window.carregarHistoricoFinanceiroAdmin = async function () {
  const container = document.getElementById("listaFinanceiroAdmin");
  if (!container) return;

  const minhaReq = ++reqFinanceiroAdmin;

  // Lê os filtros diretamente dos campos da tela
  const ordem = document.getElementById("filtroDataFinanceiro").value;
  const status = document.getElementById("filtroStatusFinanceiro").value;
  const profissional = document.getElementById("filtroProfissionalFinanceiro").value;

  let dataInicio = document.getElementById("filtroDataInicioFinanceiro")?.value || "";
  let dataFim = document.getElementById("filtroDataFimFinanceiro")?.value || "";

  // Se o usuário preencher data final menor que a inicial, ajusta a ordem automaticamente
  if (dataInicio && dataFim && dataInicio > dataFim) {
    [dataInicio, dataFim] = [dataFim, dataInicio];
  }

  container.innerHTML = "<p style='color: #666; text-align: center; padding: 20px;'>⏳ Carregando histórico financeiro...</p>";

  const crescente = ordem === "antiga";
  let query = window.supabaseClient
    .from("consultas")
    .select("*")
    .order("data", { ascending: crescente })
    .order("hora", { ascending: crescente });

  if (profissional) query = query.eq("profissional", profissional);

  if (status === "todas_canceladas") {
    query = query.in("status_geral", ["cancelada", "cancelada_reembolso", "cancelada_reembolsada"]);
  } else if (status) {
    query = query.eq("status_geral", status);
  }

  // Filtro por período ("De" até "Até")
  if (dataInicio) query = query.gte("data", dataInicio);
  if (dataFim) query = query.lte("data", dataFim);

  const [{ data: consultas, error }, { data: pacientes }] = await Promise.all([
    query,
    window.supabaseClient.from("pacientes").select("cpf, nome")
  ]);

  if (minhaReq !== reqFinanceiroAdmin) return; // chegou uma busca mais nova, ignora esta

  if (error) {
    console.error("Erro ao carregar histórico financeiro:", error);
    container.innerHTML = "<p style='color: #d9534f; text-align: center;'>❌ Erro ao carregar os dados financeiros do servidor.</p>";
    return;
  }

  if (!consultas || consultas.length === 0) {
    container.innerHTML = "<p style='color: #777; text-align: center; padding: 20px;'>Nenhum registro financeiro encontrado para os filtros selecionados.</p>";
    return;
  }

  const opcoesStatus = [
    ["agendada", "AGENDADA"],
    ["finalizada", "CONCLUÍDA"],
    ["ausente", "PACIENTE FALTOU"],
    ["cancelada_reembolso", "CANCELADA - REEMBOLSAR"],
    ["cancelada_reembolsada", "CANCELADA / REEMBOLSADA"],
    ["pendente_pagamento", "AGUARDANDO PAGAMENTO"],
    ["cancelada", "CANCELADA"],
    ["repasse_concluido", "REPASSE CONCLUÍDO"]
  ];

  const cards = consultas.map(consulta => {
    const paciente = pacientes ? pacientes.find(p => String(p.cpf).replace(/\D/g, "") === String(consulta.paciente_cpf).replace(/\D/g, "")) : null;
    const nomePac = paciente ? paciente.nome : "Paciente não identificado";

    let dataFormatada = "Data não definida";
    if (consulta.data) {
      const [ano, mes, dia] = consulta.data.split("-");
      dataFormatada = `${dia}/${mes}/${ano}`;
    }

    let dataAtualizacaoTexto = "Não alterado recentemente";
    if (consulta.atualizado_em) {
      const d = new Date(consulta.atualizado_em);
      const p2 = n => String(n).padStart(2, "0");
      dataAtualizacaoTexto = `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} às ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    }

    const options = opcoesStatus.map(([valor, rotulo]) =>
      `<option value="${valor}" ${consulta.status_geral === valor ? "selected" : ""}>${rotulo}</option>`
    ).join("");

    return `
      <div style="background: white; padding: 20px; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; box-shadow: 0 2px 8px rgba(0,0,0,0.05); border: 1px solid #eee; gap: 15px; flex-wrap: wrap;">
        <div>
          <h3 style="font-size: 16px; color: #333; margin-bottom: 5px;">${dataFormatada} às ${consulta.hora ? consulta.hora.substring(0, 5) : "--:--"}</h3>
          <p style="font-size: 13px; color: #555; margin-bottom: 3px;"><strong>Profissional:</strong> ${escaparHTML(consulta.profissional)}</p>
          <p style="font-size: 13px; color: #555; margin-bottom: 5px;"><strong>Paciente:</strong> ${escaparHTML(nomePac)} (CPF: ${escaparHTML(consulta.paciente_cpf)})</p>
          <p style="font-size: 11px; color: #0F766E; margin: 0; cursor: pointer; text-decoration: underline;" title="Clique para ver o histórico detalhado" onclick="abrirHistoricoAlteracoes('${consulta.id}')">
            🕒 <strong>Última alteração:</strong> ${dataAtualizacaoTexto} (Ver histórico)
          </p>
        </div>

        <div style="display: flex; flex-direction: column; gap: 8px; align-items: flex-end;">
          <select id="status_${consulta.id}" style="padding: 6px 10px; border-radius: 4px; border: 1px solid #ccc; font-size: 12px; font-weight: bold; background: #f9f9f9; cursor: pointer;">
            ${options}
          </select>
          <button onclick="alterarStatusFinanceiroAdmin('${consulta.id}')" style="background: #0F766E; color: white; border: none; padding: 6px 12px; border-radius: 4px; font-size: 12px; font-weight: bold; cursor: pointer;">
            💾 Salvar Status
          </button>
        </div>
      </div>`;
  });

  container.innerHTML =
    `<p style="color: #0F4C5C; font-weight: bold; margin: 0;">${consultas.length} consulta(s) encontrada(s):</p>` +
    cards.join("");
};

function normalizarCaminhoCurriculo(caminhoBruto) {
  if (!caminhoBruto) return "";
  let limpo = String(caminhoBruto).trim();

  // Se vier uma URL completa do Supabase Storage, extrai o caminho após /curriculos/
  const matchUrl = limpo.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/curriculos\/(.+?)(?:\?.*)?$/i);
  if (matchUrl && matchUrl[1]) {
    limpo = decodeURIComponent(matchUrl[1]);
  }

  // Remove barra inicial e prefixo "curriculos/" caso venha duplicado
  limpo = limpo.replace(/^\/+/, "").replace(/^curriculos\//i, "");
  return limpo;
}

window.abrirCurriculo = async function (caminho) {
  const caminhoLimpo = normalizarCaminhoCurriculo(caminho);

  if (!caminhoLimpo) {
    alert("Caminho do currículo inválido ou não informado.");
    return;
  }

  let { data, error } = await supabaseClient
    .storage
    .from("curriculos")
    .createSignedUrl(caminhoLimpo, 60);

  // Fallback: se não encontrou o nome exato, busca arquivos com o mesmo CPF
  if (error && /object not found/i.test(error.message || "")) {
    const prefixoCpf = caminhoLimpo.split("_")[0];
    if (prefixoCpf && /^\d{11}$/.test(prefixoCpf)) {
      const { data: lista } = await supabaseClient
        .storage
        .from("curriculos")
        .list("", {
          search: prefixoCpf,
          sortBy: { column: "created_at", order: "desc" },
        });

      const candidatosArquivo = (lista || []).filter(
        (item) => item.name && item.name.startsWith(prefixoCpf + "_")
      );

      // Se houver mais de um arquivo para o mesmo CPF, pega o mais recente
      const escolhido = candidatosArquivo[0];

      if (escolhido) {
        console.warn("Usando arquivo encontrado por prefixo do CPF:", {
          esperado: caminhoLimpo,
          encontrado: escolhido.name,
          totalEncontrados: candidatosArquivo.length,
        });

        const retry = await supabaseClient
          .storage
          .from("curriculos")
          .createSignedUrl(escolhido.name, 60);

        data = retry.data;
        error = retry.error;
      }
    }
  }

  if (error || !data || !data.signedUrl) {
    console.error("Erro ao gerar URL assinada do currículo:", {
      caminhoOriginal: caminho,
      caminhoLimpo,
      error,
    });
    alert(
      `Currículo não encontrado no armazenamento (${caminhoLimpo}). Verifique se o arquivo foi enviado corretamente ao bucket 'curriculos'.`
    );
    return;
  }

  window.open(data.signedUrl, "_blank", "noopener,noreferrer");
};

/* =====================================================
   🔹 ANIMAÇÃO DO NOTEBOOK 3D (HOME)
===================================================== */
(function () {
  const secao = document.getElementById('nb-secao-notebook');
  const palco = document.getElementById('nb-sticky');
  const laptop = document.getElementById('nb-laptop');
  const lid = document.getElementById('nb-lid');
  const shadow = document.getElementById('nb-shadow');
  const label = document.getElementById('nb-progresso-label');

  // Trava de segurança: se não estiver na Home, ele para aqui.
  if (!secao || !palco || !lid) return;

  // Ângulos da tampa: -90° = fechada | +12° = aberta
  const ANGULO_FECHADO = -90;
  const ANGULO_ABERTO = 12;
  const FRACAO_ABERTURA = 0.65;

  const reduzirMovimento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let atual = 0;
  let alvo = 0;
  let rafId = null;

  function limitar(v) { return Math.max(0, Math.min(1, v)); }

  function calcularAlvo() {
    const rect = secao.getBoundingClientRect();
    const topoFixo = parseFloat(getComputedStyle(palco).top) || 0;
    const total = secao.offsetHeight - palco.offsetHeight;
    const percorrido = topoFixo - rect.top;
    const bruto = total > 0 ? percorrido / total : 1;
    alvo = limitar(bruto / FRACAO_ABERTURA);
  }

  function aplicar(p) {
    const s = p * p * (3 - 2 * p);
    const angulo = ANGULO_FECHADO + s * (ANGULO_ABERTO - ANGULO_FECHADO);
    const folga = (-2 * (1 - s)).toFixed(2);

    lid.style.transform = 'translateY(' + folga + 'px) rotateX(' + angulo.toFixed(2) + 'deg)';
    if (laptop) laptop.style.setProperty('--p', s.toFixed(3));

    if (shadow) {
      const sobe = (1 - s) * laptop.offsetHeight * -0.66;
      shadow.style.transform = 'translateX(-50%) translateY(' + sobe.toFixed(1) + 'px) scaleX(' + (0.9 + s * 0.1).toFixed(3) + ')';
      shadow.style.opacity = (0.3 + s * 0.12).toFixed(2);
    }
    if (label) label.textContent = Math.round(s * 100) + '%';
  }

  function animar() {
    atual += (alvo - atual) * 0.14;
    if (Math.abs(alvo - atual) < 0.0008) atual = alvo;
    aplicar(atual);
    rafId = (atual !== alvo) ? requestAnimationFrame(animar) : null;
  }

  function aoRolarOuRedimensionar() {
    calcularAlvo();
    if (!rafId) rafId = requestAnimationFrame(animar);
  }

  if (reduzirMovimento) {
    aplicar(1);
    return;
  }

  window.addEventListener('scroll', aoRolarOuRedimensionar, { passive: true });
  window.addEventListener('resize', aoRolarOuRedimensionar, { passive: true });

  calcularAlvo();
  atual = alvo;
  aplicar(atual);
})();

/* =====================================================
   🔹 FORMULÁRIO TRABALHE CONOSCO (UPLOAD + SUPABASE)
===================================================== */
document.addEventListener("DOMContentLoaded", function () {
  const formTrabalhe = document.getElementById("formTrabalheConosco");
  if (!formTrabalhe) return;

  // Máscara simples de CPF
  const cpfInput = document.getElementById("candCpf");
  if (cpfInput) {
    cpfInput.addEventListener("input", function () {
      let v = this.value.replace(/\D/g, "").substring(0, 11);
      if (v.length > 9) v = v.replace(/(\d{3})(\d{3})(\d{3})(\d{0,2})/, "$1.$2.$3-$4");
      else if (v.length > 6) v = v.replace(/(\d{3})(\d{3})(\d{0,3})/, "$1.$2.$3");
      else if (v.length > 3) v = v.replace(/(\d{3})(\d{0,3})/, "$1.$2");
      this.value = v;
    });
  }

  // Máscara simples de CEP + ViaCEP
  const cepInput = document.getElementById("candCep");
  if (cepInput) {
    cepInput.addEventListener("input", function () {
      let v = this.value.replace(/\D/g, "").substring(0, 8);
      if (v.length > 5) v = v.replace(/^(\d{5})(\d)/, "$1-$2");
      this.value = v;
    });

    cepInput.addEventListener("blur", async function () {
      const cepLimpo = this.value.replace(/\D/g, "");
      if (cepLimpo.length !== 8) return;
      try {
        const res = await fetch(`https://viacep.com.br/ws/${cepLimpo}/json/`);
        const data = await res.json();
        if (!data.erro) {
          if (document.getElementById("candRua")) document.getElementById("candRua").value = data.logradouro || "";
          if (document.getElementById("candBairro")) document.getElementById("candBairro").value = data.bairro || "";
          if (document.getElementById("candCidade")) document.getElementById("candCidade").value = data.localidade || "";
          if (document.getElementById("candUf")) document.getElementById("candUf").value = data.uf || "";
        }
      } catch (err) {
        console.error("Erro ao buscar CEP:", err);
      }
    });
  }

  formTrabalhe.addEventListener("submit", async function (e) {
    e.preventDefault();

    const btn = formTrabalhe.querySelector("button[type='submit']");
    const textoOriginal = btn ? btn.innerText : "Enviar Ficha para Avaliação →";

    const arquivoInput = document.getElementById("candCurriculo");
    const arquivo = arquivoInput && arquivoInput.files ? arquivoInput.files[0] : null;

    if (!arquivo) {
      alert("Por favor, anexe seu currículo em PDF.");
      return;
    }

    if (arquivo.type !== "application/pdf" && !arquivo.name.toLowerCase().endsWith(".pdf")) {
      alert("Envie apenas arquivos em formato PDF.");
      return;
    }

    const limiteBytes = 5 * 1024 * 1024; // 5 MB
    if (arquivo.size > limiteBytes) {
      alert("O arquivo PDF deve ter no máximo 5 MB.");
      return;
    }

    if (btn) {
      btn.innerText = "⏳ Enviando ficha...";
      btn.disabled = true;
    }

    try {
      const cpfLimpo = document.getElementById("candCpf").value.replace(/\D/g, "");
      const nomeArquivoStorage = `${cpfLimpo}_${Date.now()}.pdf`;

      // 1. Upload do PDF no bucket 'curriculos'
      const { error: uploadError } = await supabaseClient.storage
        .from("curriculos")
        .upload(nomeArquivoStorage, arquivo, {
          contentType: "application/pdf",
          upsert: false
        });

      if (uploadError) {
        console.error("Erro no upload do currículo:", uploadError);
        alert("Erro ao enviar o PDF do currículo. Verifique o bucket 'curriculos' e as permissões no Supabase.");
        if (btn) { btn.innerText = textoOriginal; btn.disabled = false; }
        return;
      }

      const atendeOnlineMarcado = document.querySelector('input[name="atendeOnline"]:checked');
      const atendeOnlineBool = atendeOnlineMarcado ? atendeOnlineMarcado.value === "Sim" : null;

      const comoConheceuSelecionados = Array.from(
        document.querySelectorAll('input[name="comoConheceu"]:checked')
      ).map(el => el.value);

      const novaFicha = {
        nome: document.getElementById("candNome").value.trim(),
        cpf: cpfLimpo,
        nascimento: document.getElementById("candNascimento").value,
        telefone: document.getElementById("candTelefone").value.trim(),
        email: document.getElementById("candEmail").value.trim().toLowerCase(),
        cep: document.getElementById("candCep").value.trim(),
        rua: document.getElementById("candRua").value.trim(),
        numero: document.getElementById("candNumero").value.trim(),
        complemento: document.getElementById("candComplemento").value.trim(),
        bairro: document.getElementById("candBairro").value.trim(),
        cidade: document.getElementById("candCidade").value.trim(),
        uf: document.getElementById("candUf").value.trim().toUpperCase(),
        profissao: document.getElementById("candProfissao").value,
        registro: document.getElementById("candRegistro").value.trim(),
        estado: document.getElementById("candEstado").value.trim().toUpperCase(),
        exp: Number(document.getElementById("candExp").value) || 0,
        publico: document.getElementById("candPublico").value.trim(),
        atuacao: document.getElementById("candAtuacao").value.trim(),
        atende_online: atendeOnlineBool,
        como_conheceu: comoConheceuSelecionados,
        curriculo_path: nomeArquivoStorage
      };

      // 2. Insere na tabela 'candidatos_espera'
      const { error: insertError } = await supabaseClient
        .from("candidatos_espera")
        .insert([novaFicha]);

      if (insertError) {
        console.error("Erro ao inserir em candidatos_espera:", insertError);
        alert("Erro ao salvar sua ficha: " + insertError.message);
        if (btn) { btn.innerText = textoOriginal; btn.disabled = false; }
        return;
      }

      formTrabalhe.reset();
      formTrabalhe.style.display = "none";
      const msgSucesso = document.getElementById("msgSucessoTrabalhe");
      if (msgSucesso) msgSucesso.style.display = "block";

    } catch (err) {
      console.error("Erro inesperado no envio da ficha:", err);
      alert("Ocorreu um erro inesperado ao enviar a ficha.");
      if (btn) { btn.innerText = textoOriginal; btn.disabled = false; }
    }
  });
});

/* =====================================================
   📰 SISTEMA DE BLOG (PAINEL ADMIN + PÁGINA BLOG.HTML)
===================================================== */

const PAGINAS_PERMITIDAS_BOTAO_BLOG = [
  "index.html",
  "conheca.html",
  "profissionais.html",
  "profissionais.html?esp=psicologia",
  "profissionais.html?esp=nutricao",
  "profissionais.html?esp=fono",
  "contato.html",
  "area-paciente.html",
  "area-profissional.html",
  "trabalhe-conosco.html",
  "termos.html"
];

const TAMANHO_FONTE_MIN_BLOG = 8;
const TAMANHO_FONTE_MAX_BLOG = 72;
let ultimaSelecaoEditorBlog = null;

function normalizarTamanhoFonteBlog(valor) {
  if (valor === null || valor === undefined) return null;
  const match = String(valor).trim().match(/^(\d{1,2})(?:px)?$/i);
  if (!match) return null;
  const num = parseInt(match[1], 10);
  if (Number.isNaN(num) || num < TAMANHO_FONTE_MIN_BLOG || num > TAMANHO_FONTE_MAX_BLOG) {
    return null;
  }
  return `${num}px`;
}

function popularSeletorTamanhoFonteBlog() {
  const select = document.getElementById("selectTamanhoFonteBlog");
  if (!select || select.dataset.populado === "1") return;
  select.dataset.populado = "1";

  const tamanhosComuns = [8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 25, 28, 32, 36, 40, 48, 50, 56, 64, 72];
  for (let n = TAMANHO_FONTE_MIN_BLOG; n <= TAMANHO_FONTE_MAX_BLOG; n++) {
    if (!tamanhosComuns.includes(n)) tamanhosComuns.push(n);
  }
  tamanhosComuns.sort((a, b) => a - b);

  tamanhosComuns.forEach(tam => {
    const opt = document.createElement("option");
    opt.value = `${tam}px`;
    opt.textContent = `${tam}`;
    select.appendChild(opt);
  });
}

function validarDestinoBotaoBlog(destino) {
  const limpo = String(destino || "").trim();
  if (!limpo) return null;
  if (limpo.toLowerCase().includes("admin")) return null;
  return PAGINAS_PERMITIDAS_BOTAO_BLOG.includes(limpo) ? limpo : null;
}

function sanitizarHTMLPostBlog(htmlBruto) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${htmlBruto || ""}</div>`, "text/html");
  const tagsPermitidas = new Set(["P", "BR", "B", "STRONG", "I", "EM", "U", "UL", "OL", "LI", "IMG", "DIV", "SPAN"]);

  function limparNo(no) {
    const filhos = Array.from(no.childNodes);
    filhos.forEach(filho => {
      if (filho.nodeType === Node.ELEMENT_NODE) {
        const tag = filho.tagName.toUpperCase();
        if (!tagsPermitidas.has(tag)) {
          if (tag === "SCRIPT" || tag === "STYLE" || tag === "IFRAME") {
            filho.remove();
          } else {
            const texto = document.createTextNode(filho.textContent || "");
            filho.replaceWith(texto);
          }
          return;
        }

        const tamanhoNormalizado = filho.style
          ? normalizarTamanhoFonteBlog(filho.style.fontSize)
          : null;

        Array.from(filho.attributes).forEach(attr => {
          const nomeAttr = attr.name.toLowerCase();
          if (tag === "IMG" && (nomeAttr === "src" || nomeAttr === "alt")) {
            const val = attr.value.trim();
            if (nomeAttr === "src" && !/^https?:\/\//i.test(val) && !/^data:image\//i.test(val)) {
              filho.removeAttribute(attr.name);
            }
          } else {
            filho.removeAttribute(attr.name);
          }
        });

        if (tag === "IMG") {
          filho.style.maxWidth = "100%";
          filho.style.height = "auto";
          filho.style.borderRadius = "8px";
          filho.style.margin = "14px 0";
          filho.style.display = "block";
        } else if (tamanhoNormalizado) {
          filho.style.fontSize = tamanhoNormalizado;
        }

        limparNo(filho);
      }
    });
  }

  const raiz = doc.body.firstElementChild;
  if (raiz) limparNo(raiz);
  return raiz ? raiz.innerHTML : "";
}

function formatarDataCurtaBlog(isoStr) {
  if (!isoStr) return "";
  const dt = new Date(isoStr);
  if (isNaN(dt.getTime())) return "";
  const meses = [
    "janeiro", "fevereiro", "março", "abril", "maio", "junho",
    "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"
  ];
  const dia = dt.getDate();
  const mes = meses[dt.getMonth()];
  return `${dia} de ${mes}`;
}

async function uploadImagemBlogSupabase(arquivo) {
  if (!arquivo) return null;
  if (!arquivo.type.startsWith("image/")) {
    throw new Error("Selecione apenas arquivos de imagem (JPG, PNG, WEBP).");
  }
  if (arquivo.size > 6 * 1024 * 1024) {
    throw new Error("A imagem deve ter no máximo 6 MB.");
  }

  const ext = (arquivo.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
  const nomeUnico = `post_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${ext}`;

  const { error } = await supabaseClient
    .storage
    .from("blog-imagens")
    .upload(nomeUnico, arquivo, { cacheControl: "3600", upsert: false });

  if (error) {
    throw new Error("Erro ao enviar imagem: " + error.message);
  }

  const { data: urlData } = supabaseClient
    .storage
    .from("blog-imagens")
    .getPublicUrl(nomeUnico);

  return urlData.publicUrl;
}

// --- Controles do Editor no Painel Admin ---
window.executarComandoEditorBlog = function (comando, valor = null) {
  const editor = document.getElementById("editorConteudoBlog");
  if (!editor) return;
  editor.focus();
  document.execCommand(comando, false, valor);
};

window.salvarSelecaoEditorBlog = function () {
  const editor = document.getElementById("editorConteudoBlog");
  const sel = window.getSelection();
  if (!editor || !sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  if (editor.contains(range.commonAncestorContainer)) {
    ultimaSelecaoEditorBlog = range.cloneRange();
  }
};

window.alterarTamanhoFonteBlog = function (valorTamanho) {
  const editor = document.getElementById("editorConteudoBlog");
  const select = document.getElementById("selectTamanhoFonteBlog");
  const tamanhoPx = normalizarTamanhoFonteBlog(valorTamanho);

  if (!editor) return;
  if (!tamanhoPx) {
    if (valorTamanho) {
      alert(`Escolha um tamanho de fonte entre ${TAMANHO_FONTE_MIN_BLOG} e ${TAMANHO_FONTE_MAX_BLOG}.`);
    }
    if (select) select.value = "";
    return;
  }

  editor.focus();
  const sel = window.getSelection();

  if (ultimaSelecaoEditorBlog && sel) {
    sel.removeAllRanges();
    sel.addRange(ultimaSelecaoEditorBlog);
  }

  if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editor.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    const span = document.createElement("span");
    span.style.fontSize = tamanhoPx;

    try {
      range.surroundContents(span);
    } catch {
      const fragmento = range.extractContents();
      span.appendChild(fragmento);
      range.insertNode(span);
    }

    const novoRange = document.createRange();
    novoRange.selectNodeContents(span);
    sel.removeAllRanges();
    sel.addRange(novoRange);
    ultimaSelecaoEditorBlog = novoRange.cloneRange();
  } else {
    editor.style.fontSize = tamanhoPx;
  }

  if (select) select.value = "";
};

window.alternarConfigBotaoBlog = function () {
  const chk = document.getElementById("blogUsarBotao");
  const box = document.getElementById("configBotaoBlog");
  if (!chk || !box) return;
  box.style.display = chk.checked ? "flex" : "none";
};

window.previewCapaBlogAdmin = function (input) {
  const previewBox = document.getElementById("previewCapaBlogContainer");
  const previewImg = document.getElementById("previewCapaBlogImg");
  const btnRemover = document.getElementById("btnRemoverCapaBlog");

  if (input && input.files && input.files[0]) {
    const reader = new FileReader();
    reader.onload = function (e) {
      if (previewImg) previewImg.src = e.target.result;
      if (previewBox) previewBox.style.display = "block";
      if (btnRemover) btnRemover.style.display = "inline-block";
    };
    reader.readAsDataURL(input.files[0]);
  }
};

window.removerCapaBlogAdmin = function () {
  const input = document.getElementById("blogCapaInput");
  const urlAtual = document.getElementById("blogCapaUrlAtual");
  const previewBox = document.getElementById("previewCapaBlogContainer");
  const previewImg = document.getElementById("previewCapaBlogImg");
  const btnRemover = document.getElementById("btnRemoverCapaBlog");

  if (input) input.value = "";
  if (urlAtual) urlAtual.value = "";
  if (previewImg) previewImg.src = "";
  if (previewBox) previewBox.style.display = "none";
  if (btnRemover) btnRemover.style.display = "none";
};

window.inserirImagemNoCorpoBlog = async function (input) {
  if (!input || !input.files || !input.files[0]) return;
  const arquivo = input.files[0];
  const editor = document.getElementById("editorConteudoBlog");
  if (!editor) return;

  try {
    const urlImagem = await uploadImagemBlogSupabase(arquivo);
    editor.focus();
    const imgHtml = `<p><img src="${escaparHTML(urlImagem)}" alt="Imagem do artigo"></p><p><br></p>`;
    document.execCommand("insertHTML", false, imgHtml);
  } catch (err) {
    console.error(err);
    alert("❌ " + err.message);
  } finally {
    input.value = "";
  }
};

window.resetarFormularioBlogAdmin = function () {
  document.getElementById("blogPostIdEdicao").value = "";
  document.getElementById("tituloFormBlogAdmin").innerText = "✍️ Nova Postagem";
  document.getElementById("blogTitulo").value = "";
  const editor = document.getElementById("editorConteudoBlog");
  if (editor) {
    editor.style.fontSize = "15px";
    editor.innerHTML = "<p>Escreva o conteúdo da postagem aqui...</p>";
  }
  const selFonte = document.getElementById("selectTamanhoFonteBlog");
  if (selFonte) selFonte.value = "";
  window.removerCapaBlogAdmin();

  const chk = document.getElementById("blogUsarBotao");
  if (chk) chk.checked = false;
  window.alternarConfigBotaoBlog();
  document.getElementById("blogBotaoTexto").value = "";
  document.getElementById("blogBotaoDestino").value = "index.html";

  const btnPub = document.getElementById("btnPublicarPostBlog");
  const btnCanc = document.getElementById("btnCancelarEdicaoBlog");
  if (btnPub) btnPub.innerText = "🚀 Publicar Postagem";
  if (btnCanc) btnCanc.style.display = "none";
};

window.salvarPostagemBlogAdmin = async function () {
  const titulo = document.getElementById("blogTitulo").value.trim();
  const editor = document.getElementById("editorConteudoBlog");
  const conteudoLimpo = sanitizarHTMLPostBlog(editor ? editor.innerHTML : "");
  const textoPuro = (editor ? editor.innerText : "").trim();
  const idEdicao = document.getElementById("blogPostIdEdicao").value.trim();

  if (!titulo) {
    alert("Digite o título da postagem.");
    return;
  }

  if (!textoPuro && !conteudoLimpo.includes("<img")) {
    alert("Escreva o conteúdo da postagem antes de publicar.");
    return;
  }

  const usarBotao = document.getElementById("blogUsarBotao").checked;
  let botaoTexto = null;
  let botaoDestino = null;

  if (usarBotao) {
    botaoTexto = document.getElementById("blogBotaoTexto").value.trim();
    const destinoEscolhido = document.getElementById("blogBotaoDestino").value;
    botaoDestino = validarDestinoBotaoBlog(destinoEscolhido);

    if (!botaoTexto) {
      alert("Digite o texto que aparecerá dentro do botão.");
      return;
    }
    if (!botaoDestino) {
      alert("Selecione uma página interna válida (a página do administrador não é permitida).");
      return;
    }
  }

  const btn = document.getElementById("btnPublicarPostBlog");
  const textoBtnOriginal = btn.innerText;
  btn.disabled = true;
  btn.innerText = "⏳ Salvando...";

  try {
    let capaUrl = document.getElementById("blogCapaUrlAtual").value.trim() || null;
    const capaInput = document.getElementById("blogCapaInput");
    if (capaInput && capaInput.files && capaInput.files[0]) {
      capaUrl = await uploadImagemBlogSupabase(capaInput.files[0]);
    }

    const payload = {
      titulo,
      capa_url: capaUrl,
      conteudo_html: conteudoLimpo,
      botao_texto: botaoTexto,
      botao_destino: botaoDestino,
      autor: "Por equipe Integra Saúde",
      atualizado_em: new Date().toISOString()
    };

    let error = null;
    if (idEdicao) {
      ({ error } = await supabaseClient.from("blog_posts").update(payload).eq("id", idEdicao));
    } else {
      ({ error } = await supabaseClient.from("blog_posts").insert([payload]));
    }

    if (error) throw error;

    alert(idEdicao ? "✅ Postagem atualizada com sucesso!" : "✅ Postagem publicada no Blog!");
    window.resetarFormularioBlogAdmin();
    await window.renderizarAdminBlog();
  } catch (err) {
    console.error("Erro ao salvar postagem:", err);
    alert("❌ Erro ao salvar postagem: " + err.message);
  } finally {
    btn.disabled = false;
    btn.innerText = textoBtnOriginal;
  }
};

window.editarPostagemBlogAdmin = function (idPost) {
  const post = (window.postsBlogAdminCache || {})[String(idPost)];
  if (!post) {
    alert("Não foi possível localizar os dados desta postagem.");
    return;
  }

  document.getElementById("blogPostIdEdicao").value = post.id;
  document.getElementById("tituloFormBlogAdmin").innerText = "✏️ Editando Postagem";
  document.getElementById("blogTitulo").value = post.titulo || "";
  document.getElementById("editorConteudoBlog").innerHTML = post.conteudo_html || "";

  if (post.capa_url) {
    document.getElementById("blogCapaUrlAtual").value = post.capa_url;
    document.getElementById("previewCapaBlogImg").src = post.capa_url;
    document.getElementById("previewCapaBlogContainer").style.display = "block";
    document.getElementById("btnRemoverCapaBlog").style.display = "inline-block";
  } else {
    window.removerCapaBlogAdmin();
  }

  const chk = document.getElementById("blogUsarBotao");
  if (post.botao_texto && post.botao_destino) {
    chk.checked = true;
    window.alternarConfigBotaoBlog();
    document.getElementById("blogBotaoTexto").value = post.botao_texto;
    document.getElementById("blogBotaoDestino").value = validarDestinoBotaoBlog(post.botao_destino) || "index.html";
  } else {
    chk.checked = false;
    window.alternarConfigBotaoBlog();
    document.getElementById("blogBotaoTexto").value = "";
  }

  document.getElementById("btnPublicarPostBlog").innerText = "💾 Salvar Alterações";
  document.getElementById("btnCancelarEdicaoBlog").style.display = "inline-block";
  document.getElementById("abaBlog").scrollIntoView({ behavior: "smooth" });
};

window.excluirPostagemBlogAdmin = async function (idPost) {
  if (!confirm("Tem certeza que deseja excluir esta postagem do blog?")) return;

  const { error } = await supabaseClient.from("blog_posts").delete().eq("id", idPost);
  if (error) {
    alert("❌ Erro ao excluir postagem: " + error.message);
    return;
  }

  await window.renderizarAdminBlog();
};

function configurarEventosListaBlogAdmin(listaDiv) {
  if (!listaDiv || listaDiv.dataset.eventosConfigurados === "1") return;
  listaDiv.dataset.eventosConfigurados = "1";

  listaDiv.addEventListener("click", function (e) {
    const btnEditar = e.target.closest(".btn-editar-post-blog");
    if (btnEditar) {
      const idPost = btnEditar.getAttribute("data-post-id");
      if (idPost) window.editarPostagemBlogAdmin(idPost);
      return;
    }

    const btnExcluir = e.target.closest(".btn-excluir-post-blog");
    if (btnExcluir) {
      const idPost = btnExcluir.getAttribute("data-post-id");
      if (idPost) window.excluirPostagemBlogAdmin(idPost);
    }
  });
}

window.renderizarAdminBlog = async function () {
  const listaDiv = document.getElementById("listaPostsBlogAdmin");
  if (!listaDiv) return;

  configurarEventosListaBlogAdmin(listaDiv);
  listaDiv.innerHTML = "<p style='color: #666;'>⏳ Carregando postagens...</p>";

  const { data: posts, error } = await supabaseClient
    .from("blog_posts")
    .select("*")
    .order("criado_em", { ascending: false });

  if (error) {
    listaDiv.innerHTML = `<p style="color: #d9534f;">Erro ao carregar postagens: ${escaparHTML(error.message)}</p>`;
    return;
  }

  if (!posts || posts.length === 0) {
    listaDiv.innerHTML = "<p style='color: #666;'>Nenhuma postagem publicada ainda.</p>";
    return;
  }

  window.postsBlogAdminCache = {};
  listaDiv.innerHTML = posts.map(post => {
    const idStr = String(post.id);
    window.postsBlogAdminCache[idStr] = post;
    const dataFmt = formatarDataCurtaBlog(post.criado_em);
    const thumb = post.capa_url
      ? `<img src="${escaparHTML(post.capa_url)}" alt="Capa" style="width: 110px; height: 74px; object-fit: cover; border-radius: 6px; border: 1px solid #e2e8f0;">`
      : `<div style="width: 110px; height: 74px; border-radius: 6px; background: #e2e8f0; display: flex; align-items: center; justify-content: center; color: #64748b; font-size: 12px;">Sem capa</div>`;

    return `
      <div style="background: #fff; padding: 16px; border-radius: 8px; border-left: 5px solid #0F766E; box-shadow: 0 2px 6px rgba(0,0,0,0.05); display: flex; justify-content: space-between; align-items: center; gap: 15px; flex-wrap: wrap;">
        <div style="display: flex; align-items: center; gap: 14px; flex: 1; min-width: 240px;">
          ${thumb}
          <div>
            <h4 style="margin: 0 0 4px 0; color: #0F4C5C; font-size: 16px;">${escaparHTML(post.titulo)}</h4>
            <p style="margin: 0; font-size: 12px; color: #64748b;">
              Por equipe Integra Saúde • ${escaparHTML(dataFmt)}
              ${post.botao_texto ? ` • Botão: "${escaparHTML(post.botao_texto)}" → ${escaparHTML(post.botao_destino)}` : ""}
            </p>
          </div>
        </div>
        <div style="display: flex; gap: 8px;">
          <button type="button" class="btn-editar-post-blog" data-post-id="${escaparHTML(idStr)}"
            style="background: #0E5F73; color: #fff; border: none; padding: 8px 14px; border-radius: 5px; font-weight: bold; font-size: 12px; cursor: pointer;">
            ✏️ Editar
          </button>
          <button type="button" class="btn-excluir-post-blog" data-post-id="${escaparHTML(idStr)}"
            style="background: #d9534f; color: #fff; border: none; padding: 8px 14px; border-radius: 5px; font-weight: bold; font-size: 12px; cursor: pointer;">
            🗑️ Excluir
          </button>
        </div>
      </div>
    `;
  }).join("");
};

function configurarEventosGridBlogPublico(grid) {
  if (!grid || grid.dataset.eventosConfigurados === "1") return;
  grid.dataset.eventosConfigurados = "1";

  grid.addEventListener("click", function (e) {
    const card = e.target.closest(".blog-card-integra");
    if (!card) return;
    const idPost = card.getAttribute("data-post-id");
    if (idPost) window.abrirArtigoBlogModal(idPost);
  });
}

// --- Renderização Pública na Página blog.html ---
window.carregarPostsPaginaBlog = async function () {
  const grid = document.querySelector(".nb-articles-grid");
  if (!grid) return;

  configurarEventosGridBlogPublico(grid);

  // Atualiza estilos sem arredondamento cortando o rodapé do card
  let style = document.getElementById("estilosBlogIntegra");
  if (!style) {
    style = document.createElement("style");
    style.id = "estilosBlogIntegra";
    document.head.appendChild(style);
  }
  style.textContent = `
    .nb-articles-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
      gap: 28px;
      align-items: stretch;
    }
    .blog-card-integra {
      background: transparent;
      border-radius: 0;
      overflow: visible;
      display: flex;
      flex-direction: column;
      cursor: pointer;
      padding: 0 2px 6px 2px;
      transition: transform 0.2s ease;
    }
    .blog-card-integra:hover {
      transform: translateY(-4px);
    }
    .blog-card-capa {
      width: 100%;
      height: 205px;
      object-fit: cover;
      border-radius: 10px;
      background: #e6eff2;
      display: block;
    }
    .blog-card-titulo {
      color: #1e4b7a;
      font-size: 20px;
      font-weight: 600;
      line-height: 1.35;
      margin: 14px 0 18px 0;
      overflow-wrap: break-word;
    }
    .blog-card-rodape {
      margin-top: auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 13px;
      color: #5b6b7c;
      width: 100%;
    }
    .blog-card-autor {
      font-weight: 600;
      color: #4a5b6c;
    }
    .blog-card-data {
      font-size: 12px;
      color: #7b8a99;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .blog-artigo-conteudo p {
      margin-bottom: 14px;
      line-height: 1.75;
      color: #2c3e50;
      font-size: 16px;
    }
    .blog-artigo-conteudo ul,
    .blog-artigo-conteudo ol {
      margin: 0 0 16px 24px;
      line-height: 1.75;
      color: #2c3e50;
      font-size: 16px;
    }
    .blog-artigo-conteudo li {
      margin-bottom: 6px;
    }
  `;

  grid.innerHTML = `<p style="grid-column: 1 / -1; color: #555; text-align: center; padding: 30px;">⏳ Carregando artigos...</p>`;

  const { data: posts, error } = await supabaseClient
    .from("blog_posts")
    .select("*")
    .order("criado_em", { ascending: false });

  if (error) {
    console.error("Erro ao carregar blog:", error);
    grid.innerHTML = `<p style="grid-column: 1 / -1; color: #d9534f; text-align: center;">Não foi possível carregar as postagens no momento.</p>`;
    return;
  }

  if (!posts || posts.length === 0) {
    grid.innerHTML = `<p style="grid-column: 1 / -1; color: #64748b; text-align: center; padding: 30px;">Nenhuma postagem publicada ainda. Volte em breve!</p>`;
    return;
  }

  window.postsBlogPublicoCache = {};
  grid.innerHTML = posts.map(post => {
    const idStr = String(post.id);
    window.postsBlogPublicoCache[idStr] = post;
    const dataCurta = formatarDataCurtaBlog(post.criado_em);
    const capaHtml = post.capa_url
      ? `<img class="blog-card-capa" src="${escaparHTML(post.capa_url)}" alt="${escaparHTML(post.titulo)}">`
      : `<div class="blog-card-capa" style="display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#0F4C5C,#0F766E);color:#fff;font-weight:700;font-size:18px;">Integra Saúde</div>`;

    return `
      <article class="blog-card-integra" data-post-id="${escaparHTML(idStr)}">
        ${capaHtml}
        <h2 class="blog-card-titulo">${escaparHTML(post.titulo)}</h2>
        <div class="blog-card-rodape">
          <span class="blog-card-autor">Por equipe Integra Saúde</span>
          <span class="blog-card-data">${escaparHTML(dataCurta)}</span>
        </div>
      </article>
    `;
  }).join("");

  const params = new URLSearchParams(window.location.search);
  const postIdUrl = params.get("post");
  if (postIdUrl && window.postsBlogPublicoCache[postIdUrl]) {
    window.abrirArtigoBlogModal(postIdUrl);
  }
};

window.abrirArtigoBlogModal = function (idPost) {
  const post = (window.postsBlogPublicoCache || {})[String(idPost)];
  if (!post) return;

  let modal = document.getElementById("modalLeituraBlog");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "modalLeituraBlog";
    modal.style.cssText = `
      position: fixed; inset: 0; background: rgba(15, 23, 42, 0.72);
      display: none; align-items: center; justify-content: center;
      z-index: 99999; padding: 18px;
    `;
    modal.innerHTML = `
      <div style="background: #fff; width: 100%; max-width: 780px; max-height: 90vh; overflow-y: auto; border-radius: 14px; padding: 28px; box-shadow: 0 18px 40px rgba(0,0,0,0.28); position: relative; font-family: 'Montserrat', sans-serif;">
        <button type="button" onclick="fecharArtigoBlogModal()"
          style="position: sticky; top: 0; float: right; background: #f1f5f9; border: none; border-radius: 50%; width: 34px; height: 34px; font-size: 16px; font-weight: bold; color: #334155; cursor: pointer;">
          ✖
        </button>
        <div id="conteudoModalArtigoBlog"></div>
      </div>
    `;
    modal.addEventListener("click", function (e) {
      if (e.target === modal) window.fecharArtigoBlogModal();
    });
    document.body.appendChild(modal);
  }

  const dataCurta = formatarDataCurtaBlog(post.criado_em);
  const capaTopo = post.capa_url
    ? `<img src="${escaparHTML(post.capa_url)}" alt="${escaparHTML(post.titulo)}" style="width: 100%; max-height: 360px; object-fit: cover; border-radius: 12px; margin-bottom: 20px;">`
    : "";

  const destinoSeguro = validarDestinoBotaoBlog(post.botao_destino);
  const botaoFinalHtml = (post.botao_texto && destinoSeguro)
    ? `<div style="margin-top: 26px;">
         <a href="${escaparHTML(destinoSeguro)}"
            style="display: inline-block; background: #0F766E; color: #fff; text-decoration: none; font-weight: 700; padding: 13px 24px; border-radius: 8px; font-size: 15px;">
            ${escaparHTML(post.botao_texto)}
         </a>
       </div>`
    : "";

  document.getElementById("conteudoModalArtigoBlog").innerHTML = `
    ${capaTopo}
    <h1 style="color: #0F4C5C; font-size: 26px; line-height: 1.3; margin: 0 0 18px 0;">${escaparHTML(post.titulo)}</h1>
    <div class="blog-artigo-conteudo">
      ${sanitizarHTMLPostBlog(post.conteudo_html)}
    </div>
    ${botaoFinalHtml}
    <div style="margin-top: 28px; padding-top: 16px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center; color: #5b6b7c; font-size: 14px;">
      <strong style="color: #334155;">Por equipe Integra Saúde</strong>
      <span>${escaparHTML(dataCurta)}</span>
    </div>
  `;

  modal.style.display = "flex";
};

window.fecharArtigoBlogModal = function () {
  const modal = document.getElementById("modalLeituraBlog");
  if (modal) modal.style.display = "none";
};

document.addEventListener("DOMContentLoaded", function () {
  popularSeletorTamanhoFonteBlog();

  if (document.querySelector(".nb-articles-grid")) {
    window.carregarPostsPaginaBlog();
  }
});

/* =====================================================
   QUESTIONÁRIO DE PRÉ-CONSULTA (NUTRIÇÃO)
===================================================== */
function ehConsultaNutricao(consulta) {
  return (consulta.especialidade || "").toLowerCase().includes("nutri");
}

async function idsRespondidosPaciente() {
  // as regras do banco (RLS) só devolvem os questionários do próprio paciente
  const { data, error } = await supabaseClient.from("questionarios_pre_consulta").select("consulta_id");
  if (error) console.error("Erro ao verificar questionários:", error);
  return new Set((data || []).map(q => String(q.consulta_id)));
}

async function idsRespondidosProfissional() {
  const prof = getProfissionalLogado();
  if (!prof) return new Set();
  const { data, error } = await supabaseClient.rpc("questionarios_respondidos", {
    p_registro: prof.registro, p_senha: prof.senha
  });
  if (error) console.error("Erro ao verificar questionários:", error);
  return new Set((data || []).map(String));
}

window.fecharModalPreConsulta = function (id) {
  document.getElementById(id).style.display = "none";
};

// id, pergunta, tipo, obrigatória
const PERGUNTAS_PRE_CONSULTA = [
  ["nome", "Nome completo", "text", true],
  ["ocupacao", "Ocupação ou profissão", "text"],
  ["periodo_trabalho", "Período de trabalho", "text", true],
  ["motivo", "Motivo da consulta", "textarea", true],
  ["cidade_estado", "Qual cidade e estado", "text", true],
  ["nascimento", "Data de nascimento", "date", true],
  ["telefone", "Telefone", "tel", true],
  ["email", "E-mail", "email", true],
  ["doencas_familia", "Histórico de doenças familiares", "textarea"],
  ["doencas", "Possui alguma doença? Diabetes, colesterol alto, hipertensão ou outras", "textarea", true],
  ["medicamentos", "Uso de medicamentos", "textarea"],
  ["suplementos", "Uso de suplementos", "textarea"],
  ["sintomas", "Sintomas gastrointestinais (azia, dor no estômago, refluxo, outros)", "textarea"],
  ["evacuacoes", "Evacua quantas vezes ao dia?", "text"],
  ["bristol", "Escala de Bristol (formato das fezes)", "select", false, [
    "Tipo 1: bolinhas duras e separadas",
    "Tipo 2: formato de salsicha, com caroços",
    "Tipo 3: formato de salsicha, com rachaduras",
    "Tipo 4: formato de salsicha, lisa e macia",
    "Tipo 5: pedaços macios, com bordas definidas",
    "Tipo 6: pastosa, com bordas irregulares",
    "Tipo 7: líquida"]],
  ["hora_dorme", "Horário que dorme", "text", false],
  ["hora_acorda", "Horário que acorda", "text", false],
  ["gosta", "Alimentos que gosta (fique livre, vamos explorar na consulta)", "textarea"],
  ["nao_gosta", "Alimentos que não gosta", "textarea", true],
  ["alergias", "Alérgico ou intolerante a algum alimento?", "textarea", true],
  ["pratica_atividade", "Pratica atividade física?", "select", true, ["Sim", "Não"]],
  ["atividade", "Qual atividade física pratica? Quantas vezes na semana?", "text", true],
  ["hora_treino", "Se treina, que horas?", "time"],
  ["peso", "Peso atual (kg)", "text"],
  ["altura", "Altura (cm)", "text"],
  ["observacoes", "Alguma observação que ache importante mencionar", "textarea"]
];

function montarCamposPreConsulta() {
  const estilo = "width:100%; padding:10px 12px; border:1px solid #cfd8dc; border-radius:8px; font:inherit;";
  document.getElementById("pc-campos").innerHTML = PERGUNTAS_PRE_CONSULTA.map(([id, rotulo, tipo, obrigatoria, opcoes]) => {
    const req = obrigatoria ? "required" : "";
    let campo = `<input id="pc-${id}" type="${tipo}" ${req} style="${estilo}">`;
    if (tipo === "textarea") campo = `<textarea id="pc-${id}" rows="2" ${req} style="${estilo}"></textarea>`;
    if (tipo === "select") campo = `<select id="pc-${id}" ${req} style="${estilo}"><option value="">Selecione</option>${opcoes.map(op => `<option>${op}</option>`).join("")}</select>`;
    return `<div id="pc-box-${id}" style="margin-bottom:12px;">
      <label for="pc-${id}" style="display:block; font-weight:600; font-size:14px; margin-bottom:4px;">${rotulo}${obrigatoria ? " *" : ""}</label>${campo}</div>`;
  }).join("") + `<label style="display:flex; gap:8px; font-size:14px; margin-bottom:18px;">
      <input type="checkbox" id="pc-autorizo" required> Autorizo o uso das informações para atendimento nutricional. *</label>`;

  const pratica = document.getElementById("pc-pratica_atividade");
  const ajustar = () => {
    const sim = pratica.value === "Sim";
    document.getElementById("pc-box-atividade").style.display = sim ? "block" : "none";
    document.getElementById("pc-atividade").required = sim;
  };
  pratica.addEventListener("change", ajustar);
  ajustar();
}

window.abrirFormularioPreConsulta = async function (consultaId) {
  const form = document.getElementById("form-pre-consulta");
  montarCamposPreConsulta();
  document.getElementById("pc-agendamento-id").value = consultaId;

  // adianta o que já está no cadastro (o paciente pode corrigir)
  const u = await getUsuarioLogado();
  const preencher = (id, valor) => { if (valor) document.getElementById(`pc-${id}`).value = valor; };
  preencher("nome", u?.nome);
  preencher("email", u?.email);
  preencher("telefone", u?.telefone);
  preencher("nascimento", u?.data_nascimento || u?.nascimento);

  document.getElementById("modal-pre-consulta-paciente").style.display = "flex";
  form.parentElement.scrollTop = 0;
};

document.getElementById("form-pre-consulta")?.addEventListener("submit", async e => {
  e.preventDefault();
  const botao = e.target.querySelector('button[type="submit"]');
  const respostas = {};
  for (const [id, rotulo, , obrigatoria] of PERGUNTAS_PRE_CONSULTA) {
    const campo = document.getElementById(`pc-${id}`);
    respostas[id] = campo.value.trim();
    if (campo.required && !respostas[id]) return alert(`Preencha: ${rotulo}`);
  }
  if (respostas.pratica_atividade !== "Sim") respostas.atividade = "";

  botao.disabled = true;
  const { data: sessao } = await supabaseClient.auth.getUser();
  if (!sessao?.user) {
    botao.disabled = false;
    return alert("Sessão expirada. Faça login novamente.");
  }

  const { error } = await supabaseClient.from("questionarios_pre_consulta").insert({
    consulta_id: document.getElementById("pc-agendamento-id").value,
    paciente_auth_id: sessao.user.id,
    respostas
  });
  botao.disabled = false;

  if (error) {
    console.error(error);
    return alert("Não foi possível enviar o questionário. Tente novamente.");
  }

  window.fecharModalPreConsulta("modal-pre-consulta-paciente");
  alert("Questionário enviado!");
  window.atualizarDashboardPaciente();
});

window.verQuestionarioProfissional = async function (consultaId, nomePaciente) {
  const prof = getProfissionalLogado();
  if (!prof) return alert("Sessão expirada. Faça login novamente.");

  const { data, error } = await supabaseClient.rpc("ler_questionario", {
    p_consulta_id: consultaId, p_registro: prof.registro, p_senha: prof.senha
  });
  const q = data?.[0];
  if (error || !q) return alert("Não foi possível abrir o questionário.");

  const linha = (rotulo, valor) => `
    <div style="padding-bottom:8px; border-bottom:1px solid #eceff1;">
      <div style="color:#607d8b;">${rotulo}</div>
      <strong style="color:#1b2a26; white-space:pre-wrap; overflow-wrap:anywhere;">${escaparHTML(valor)}</strong>
    </div>`;

  document.getElementById("pcp-subtitulo").textContent = `Respostas de ${nomePaciente}`;
  const respostas = q.respostas || {};
  document.getElementById("pcp-respostas").innerHTML = PERGUNTAS_PRE_CONSULTA
    .map(([id, rotulo]) => linha(rotulo, respostas[id] || "—")).join("");
  document.getElementById("modal-pre-consulta-profissional").style.display = "flex";
};

window.abrirRecuperarSenhaProf = function () {
  const modal = document.getElementById("modalRecuperarSenhaProf");
  const campoLogin = document.getElementById("registroProfLogin");
  const campoRec = document.getElementById("recProfIdentificador");
  if (campoRec && campoLogin?.value.trim()) {
    campoRec.value = campoLogin.value.trim();
  }
  if (modal) modal.style.display = "flex";
};

window.fecharRecuperarSenhaProf = function () {
  const modal = document.getElementById("modalRecuperarSenhaProf");
  if (modal) modal.style.display = "none";
};

document.addEventListener("DOMContentLoaded", function () {
  const formRecProf = document.getElementById("formRecuperarSenhaProf");
  if (!formRecProf) return;

  formRecProf.addEventListener("submit", async function (e) {
    e.preventDefault();
    const btn = document.getElementById("btnEnviarRecProf");
    const identificador = document.getElementById("recProfIdentificador").value.trim();
    if (!identificador) return;

    const textoOriginal = btn ? btn.innerText : "Enviar link";
    if (btn) {
      btn.disabled = true;
      btn.innerText = "Enviando...";
    }

    try {
      const { data: r, error } = await supabaseClient.functions.invoke("recuperar-senha", {
        body: { perfil: "profissional", identificador }
      });

      if (error || r?.erro) {
        alert(r?.erro || "Não foi possível enviar o e-mail de recuperação. Tente novamente.");
        return;
      }

      alert(`Enviamos o link de redefinição para ${r.email}.`);
      fecharRecuperarSenhaProf();
      formRecProf.reset();
    } catch (err) {
      console.error("Erro inesperado na recuperação do profissional:", err);
      alert("Ocorreu um erro inesperado.");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerText = textoOriginal;
      }
    }
  });
});