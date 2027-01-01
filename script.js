document.addEventListener('DOMContentLoaded', () => {

    // ===== CONFIGURAÇÕES (regras de negócio, editáveis na tela "Regras") =====
    const REGRAS_PADRAO = {
        total: 30,          // dias de férias por período
        maxPartes: 3,       // em quantas partes pode dividir
        minMaior: 14,       // ao dividir, uma parte precisa ter pelo menos isso
        minDemais: 5,       // nenhuma parte pode ser menor que isso
        intervalo: 30,      // dias de trabalho desejados entre as partes
        maxSimultaneo: 3,   // máx. de funcionários de férias ao mesmo tempo
        mesesPrazo: 11,     // prazo para iniciar após adquirir o direito
        folgas: [0],        // descanso semanal (0 = domingo ... 6 = sábado)
        feriados: ''        // feriados locais: DD/MM (todo ano) ou DD/MM/AAAA
    };
    let REGRAS = { ...REGRAS_PADRAO, ...JSON.parse(localStorage.getItem('regras_ferias') || '{}') };
    const MESES_HORIZONTE = 12;    // quanto à frente já agendamos (agendamento antecipado)

    // ===== HELPERS =====
    function lerStorage(chave) {
        return JSON.parse(localStorage.getItem(chave)) || [];
    }

    function salvarStorage(chave, valor) {
        localStorage.setItem(chave, JSON.stringify(valor));
    }

    function proximoId(lista) {
        return lista.reduce((max, item) => Math.max(max, item.id), 0) + 1;
    }

    function escapeHtml(texto) {
        const div = document.createElement('div');
        div.textContent = texto;
        return div.innerHTML;
    }

    // Pesquisa por nome: ignora maiúsculas/minúsculas e acentos ("joao" acha "JOÃO")
    let termoBusca = '';
    function normalizar(texto) {
        return String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    }
    function casaBusca(nome) {
        return normalizar(nome).includes(normalizar(termoBusca));
    }

    function hojeSemHora() {
        const h = new Date();
        h.setHours(0, 0, 0, 0);
        return h;
    }

    // Lê 'YYYY-MM-DD' (ou ISO antigo) sempre em horário LOCAL, sem erro de fuso
    function parseData(str) {
        const [ano, mes, dia] = String(str).substring(0, 10).split('-').map(Number);
        return new Date(ano, mes - 1, dia);
    }

    function formatarISO(data) {
        const a = data.getFullYear();
        const m = String(data.getMonth() + 1).padStart(2, '0');
        const d = String(data.getDate()).padStart(2, '0');
        return `${a}-${m}-${d}`;
    }

    function formatarBR(data) {
        return data.toLocaleDateString('pt-BR');
    }

    function somarDias(data, dias) {
        const n = new Date(data);
        n.setDate(n.getDate() + dias);
        return n;
    }

    function somarMeses(data, meses) {
        const n = new Date(data.getFullYear(), data.getMonth() + meses, 1);
        const ultimoDia = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate();
        n.setDate(Math.min(data.getDate(), ultimoDia)); // evita 31/jan + 1 mês = março
        return n;
    }

    // Contando o dia de início: fim = início + dias - 1
    function fimDasFerias(inicio, dias) {
        return somarDias(inicio, dias - 1);
    }

    // Duração de um agendamento (também vale para os antigos, sem o campo "dias")
    function duracao(a) {
        return Math.round((parseData(a.data_fim) - parseData(a.data_inicio)) / 86400000) + 1;
    }

    // ===== FERIADOS E DESCANSO SEMANAL (CLT, art. 134, § 3º) =====
    const FERIADOS_NACIONAIS = ['01/01', '21/04', '01/05', '07/09', '12/10', '02/11', '15/11', '20/11', '25/12'];

    function pascoa(ano) {
        const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
        const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
        const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
        const m = Math.floor((a + 11 * h + 22 * l) / 451);
        const n = h + l - 7 * m + 114;
        return new Date(ano, Math.floor(n / 31) - 1, (n % 31) + 1);
    }

    function ehFeriado(data) {
        const completa = formatarBR(data);
        const diaMes = completa.substring(0, 5);
        const locais = REGRAS.feriados.split(/[\s,;]+/);
        return FERIADOS_NACIONAIS.includes(diaMes)
            || locais.includes(diaMes) || locais.includes(completa)
            || formatarISO(data) === formatarISO(somarDias(pascoa(data.getFullYear()), -2)); // Sexta-feira Santa
    }

    // Nem o dia de início nem os dois seguintes podem ser folga ou feriado
    function inicioPermitido(data) {
        return [0, 1, 2].every(i => {
            const d = somarDias(data, i);
            return !REGRAS.folgas.includes(d.getDay()) && !ehFeriado(d);
        });
    }

    // ===== DIVISÃO DAS FÉRIAS =====
    // Devolve a mensagem de erro, ou '' se a divisão respeita as regras
    function erroDivisao(partes, r = REGRAS) {
        if (!partes.every(p => Number.isInteger(p) && p > 0)) return 'Use apenas números, ex.: 15+15.';
        if (partes.reduce((s, p) => s + p, 0) !== r.total) return `A soma precisa dar ${r.total} dias.`;
        if (partes.length === 1) return '';
        if (partes.length > r.maxPartes) return `No máximo ${r.maxPartes} partes.`;
        if (partes.some(p => p < r.minDemais)) return `Nenhuma parte pode ter menos de ${r.minDemais} dias.`;
        if (!partes.some(p => p >= r.minMaior)) return `Uma das partes precisa ter pelo menos ${r.minMaior} dias.`;
        return '';
    }

    // "15+15" -> [15, 15]; vazio -> sem divisão
    function lerDivisao(texto) {
        return texto.trim() ? texto.split('+').map(p => Number(p.trim() || NaN)) : [REGRAS.total];
    }

    function divisaoDe(m) {
        return m.divisao && !erroDivisao(m.divisao) ? m.divisao : [REGRAS.total];
    }

    // Remove os períodos ainda não iniciados (e dentro do prazo) para serem reagendados
    function liberarNaoIniciados(idFuncionario = null) {
        const hoje = hojeSemHora();
        const motoristas = lerStorage('motoristas');
        const agendamentos = lerStorage('agendamentos_ferias');
        const chave = a => `${a.id_motorista}-${a.periodo}`;
        const iniciados = new Set(agendamentos.filter(a => parseData(a.data_inicio) <= hoje).map(chave));

        salvarStorage('agendamentos_ferias', agendamentos.filter(a => {
            const m = motoristas.find(x => x.id === a.id_motorista);
            const outro = idFuncionario !== null && a.id_motorista !== idFuncionario;
            return outro || iniciados.has(chave(a)) || !m || dataLimite(m, a.periodo) < hoje;
        }));
    }

    // Primeira segunda-feira a partir da data (inclusive)
    function segundaAPartirDe(data) {
        const n = new Date(data);
        n.setHours(0, 0, 0, 0);
        n.setDate(n.getDate() + ((8 - n.getDay()) % 7));
        return n;
    }

    // ===== REGRAS DE PERÍODO AQUISITIVO =====
    // Período n (1, 2, 3...) dá direito a partir de: admissão + 12*n meses
    function dataDireito(motorista, n) {
        return somarMeses(parseData(motorista.data_admissao), 12 * n);
    }

    // Prazo máximo para iniciar as férias do período n
    function dataLimite(motorista, n) {
        return somarMeses(dataDireito(motorista, n), REGRAS.mesesPrazo);
    }

    // Quantos períodos o motorista já adquiriu até a data de referência
    function periodosAdquiridos(motorista, ref = hojeSemHora()) {
        let n = 0;
        while (dataDireito(motorista, n + 1) <= ref) n++;
        return n;
    }

    // Quantos períodos já tiveram o prazo de 11 meses ENCERRADO até a data de referência.
    function periodosVencidos(motorista, ref = hojeSemHora()) {
        let n = 0;
        while (dataLimite(motorista, n + 1) < ref) n++;
        return n;
    }

    // ===== REGRA DOS 3 MOTORISTAS =====
    // Maior número de motoristas de férias ao mesmo tempo dentro de [inicio, fim]
    function maxSimultaneos(inicio, fim, agendamentos) {
        let max = 0;
        for (let d = new Date(inicio); d <= fim; d = somarDias(d, 1)) {
            const qtd = agendamentos.filter(a =>
                parseData(a.data_inicio) <= d && parseData(a.data_fim) >= d
            ).length;
            max = Math.max(max, qtd);
        }
        return max;
    }

    function periodoTemVaga(inicio, dias, agendamentos) {
        return maxSimultaneos(inicio, fimDasFerias(inicio, dias), agendamentos) < REGRAS.maxSimultaneo;
    }

    // ===== MOTORISTAS =====
    function salvarMotorista(nome, data_admissao, ferias_em_dia = false, divisao = [REGRAS.total]) {
        const motoristas = lerStorage('motoristas');

        const motorista = {
            id: proximoId(motoristas),
            nome: nome.trim(),
            data_admissao,
            divisao,
            periodos_quitados: 0,   // períodos que já foram tirados ANTES do sistema
            ferias_tiradas: 0,
            ferias_agendadas: 0,
            ferias_a_tirar: 0
        };

        // "Férias em dia" = os períodos cujo prazo JÁ VENCEU foram tirados antes do sistema.
        // O período que acabou de ser adquirido (ainda dentro do prazo) continua pendente e será agendado.
        if (ferias_em_dia) {
            motorista.periodos_quitados = periodosVencidos(motorista);
        }

        motoristas.push(motorista);
        salvarStorage('motoristas', motoristas);

        atualizarTela();
    }

    function obterMotoristaPorId(id_motorista) {
        const motorista = lerStorage('motoristas').find(m => m.id === Number(id_motorista));
        if (!motorista) console.error('Funcionário não encontrado');
        return motorista;
    }

    // Recalcula os saldos a partir dos agendamentos (fonte única da verdade)
    function atualizarSaldos() {
        const motoristas = lerStorage('motoristas');
        const agendamentos = lerStorage('agendamentos_ferias');
        const hoje = hojeSemHora();

        motoristas.forEach(m => {
            const adquiridos = periodosAdquiridos(m, hoje);
            const meus = agendamentos.filter(a => a.id_motorista === m.id);
            // um período só conta como tirado quando todas as partes terminaram
            const periodos = [...new Set(meus.map(a => a.periodo))];
            const concluidas = periodos.filter(p =>
                meus.filter(a => a.periodo === p).every(a => parseData(a.data_fim) < hoje)).length;

            // nunca pode ter tirado mais períodos do que adquiriu
            m.ferias_tiradas = Math.min((m.periodos_quitados || 0) + concluidas, adquiridos);
            m.ferias_agendadas = periodos.length - concluidas;
            m.ferias_a_tirar = Math.max(0, adquiridos - m.ferias_tiradas);
        });

        salvarStorage('motoristas', motoristas);
    }

    // ===== AGENDAMENTO AUTOMÁTICO (ANTECIPADO) =====
    function agendarFeriasAutomatico() {
        const motoristas = lerStorage('motoristas');
        const agendamentos = lerStorage('agendamentos_ferias');
        const hoje = hojeSemHora();
        const horizonte = somarMeses(hoje, MESES_HORIZONTE);
        const primeiraSegundaPossivel = segundaAPartirDe(somarDias(hoje, 1));

        // Monta a lista de períodos que ainda não têm agendamento
        const pendentes = [];
        motoristas.forEach(m => {
            let n = (m.periodos_quitados || 0) + 1;
            while (dataDireito(m, n) <= horizonte) {
                const jaTem = agendamentos.some(a => a.id_motorista === m.id && a.periodo === n);
                // períodos com prazo já vencido não são reagendados automaticamente (tratar manualmente)
                if (!jaTem && dataLimite(m, n) >= hoje) pendentes.push({ motorista: m, periodo: n });
                n++;
            }
        });

        // Quem tem o prazo mais apertado/vencido é agendado primeiro
        pendentes.sort((a, b) =>
            dataLimite(a.motorista, a.periodo) - dataLimite(b.motorista, b.periodo)
        );

        pendentes.forEach(({ motorista, periodo }) => {
            const partes = divisaoDe(motorista);

            partes.forEach((dias, i) => {
                // Não pode sobrepor outras férias do mesmo funcionário
                const ultimoFim = agendamentos
                    .filter(a => a.id_motorista === motorista.id)
                    .reduce((max, a) => Math.max(max, parseData(a.data_fim).getTime()), 0);

                const limite = dataLimite(motorista, periodo);
                const fimPrazo = somarMeses(limite, 1);

                // Primeira segunda com vaga, respeitando o intervalo pedido
                const procurar = intervalo => {
                    const minimos = [primeiraSegundaPossivel, dataDireito(motorista, periodo)];
                    if (ultimoFim) minimos.push(somarDias(new Date(ultimoFim), 1 + intervalo));
                    let d = segundaAPartirDe(new Date(Math.max(...minimos.map(x => x.getTime()))));
                    // se a segunda não puder, tenta os dias seguintes
                    while (!inicioPermitido(d) || !periodoTemVaga(d, dias, agendamentos)) d = somarDias(d, 1);
                    return d;
                };
                const atrasado = d => d > limite || fimDasFerias(d, dias) >= fimPrazo;

                let inicio = procurar(i > 0 ? REGRAS.intervalo : 0);
                if (atrasado(inicio)) inicio = procurar(0); // abre mão do intervalo para caber no prazo

                const foraDoPrazo = atrasado(inicio);
                if (foraDoPrazo) {
                    console.warn(`[Atenção] ${motorista.nome}: período ${periodo} agendado fora do prazo.`);
                }

                agendamentos.push({
                    id: proximoId(agendamentos),
                    id_motorista: motorista.id,
                    periodo,
                    parte: i + 1,
                    partes: partes.length,
                    dias,
                    data_inicio: formatarISO(inicio),
                    data_fim: formatarISO(fimDasFerias(inicio, dias)),
                    fora_do_prazo: foraDoPrazo
                });
            });
        });

        salvarStorage('agendamentos_ferias', agendamentos);
    }

    // ===== ALTERAÇÃO MANUAL DE DATA =====
    window.alterarDataInicioFerias = function (idAgendamento, novaDataInput) {
        if (!novaDataInput) {
            alert('Escolha uma data válida.');
            return false;
        }

        const novaInicio = parseData(novaDataInput);
        const agendamentos = lerStorage('agendamentos_ferias');
        const index = agendamentos.findIndex(a => a.id === Number(idAgendamento));

        if (index === -1) {
            alert('Agendamento não encontrado!');
            return false;
        }

        const agendamento = agendamentos[index];
        const motorista = obterMotoristaPorId(agendamento.id_motorista);
        const dias = duracao(agendamento);
        const novaFim = fimDasFerias(novaInicio, dias);

        if (novaInicio < hojeSemHora()) {
            alert('A nova data não pode estar no passado.');
            return false;
        }

        if (motorista && novaInicio < dataDireito(motorista, agendamento.periodo)) {
            alert(`O funcionário só adquire esse período em ${formatarBR(dataDireito(motorista, agendamento.periodo))}.`);
            return false;
        }

        if (!inicioPermitido(novaInicio)) {
            alert('As férias não podem começar em folga ou feriado, nem nos dois dias antes deles.');
            return false;
        }

        const outros = agendamentos.filter(a => a.id !== agendamento.id);

        // Não pode sobrepor outras férias do mesmo motorista
        const sobrepoe = outros.some(a =>
            a.id_motorista === agendamento.id_motorista &&
            novaInicio <= parseData(a.data_fim) && novaFim >= parseData(a.data_inicio)
        );
        if (sobrepoe) {
            alert('Esse período sobrepõe outras férias do mesmo funcionário.');
            return false;
        }

        // Limite de 3 motoristas ao mesmo tempo
        if (!periodoTemVaga(novaInicio, dias, outros)) {
            alert(`Erro: o período escolhido já tem o limite de ${REGRAS.maxSimultaneo} funcionários em férias!`);
            return false;
        }

        // Prazo de 11 meses (permite confirmar, pois pode ser uma exceção)
        let foraDoPrazo = false;
        if (motorista && novaInicio > dataLimite(motorista, agendamento.periodo)) {
            const ok = confirm(`Essa data passa do prazo (${formatarBR(dataLimite(motorista, agendamento.periodo))}). Deseja continuar mesmo assim?`);
            if (!ok) return false;
            foraDoPrazo = true;
        }

        agendamento.data_inicio = formatarISO(novaInicio);
        agendamento.data_fim = formatarISO(novaFim);
        agendamento.fora_do_prazo = foraDoPrazo;
        salvarStorage('agendamentos_ferias', agendamentos);

        alert('Data de férias alterada com sucesso!');
        fecharModalAlterarData();
        atualizarTela();
        return true;
    };

    // ===== RENDERIZAÇÃO =====
    function carregarMotoristas() {
        const todos = lerStorage('motoristas');
        const motoristas = todos.filter(m => casaBusca(m.nome));

        const contador = document.querySelector('#contador-motoristas');
        if (contador) {
            contador.textContent = termoBusca.trim() ? `${motoristas.length} de ${todos.length}` : `${todos.length}`;
        }
        const listaMotoristas = document.querySelector('#lista-motoristas');

        listaMotoristas.innerHTML = '';

        if (todos.length === 0) {
            listaMotoristas.innerHTML = '<li class="sem-motoristas">Nenhum funcionário cadastrado.</li>';
            return;
        }

        if (motoristas.length === 0) {
            listaMotoristas.innerHTML = `<li class="sem-motoristas">Nenhum funcionário encontrado para "${escapeHtml(termoBusca)}".</li>`;
            return;
        }

        motoristas.forEach(motorista => {
            const li = document.createElement('li');
            li.className = 'card-motorista';

            li.innerHTML = `
                <div class="motorista-header">
                    <strong class="motorista-nome">${escapeHtml(motorista.nome)}</strong>
                    <span class="secundario">#${motorista.id}, admissão em ${formatarBR(parseData(motorista.data_admissao))}</span>
                </div>
                <dl class="motorista-details">
                    <div><dt>Tiradas</dt><dd>${motorista.ferias_tiradas}</dd></div>
                    <div><dt>Agendadas</dt><dd>${motorista.ferias_agendadas || 0}</dd></div>
                    <div class="${motorista.ferias_a_tirar > 0 ? 'pendente' : ''}"><dt>A tirar</dt><dd>${motorista.ferias_a_tirar}</dd></div>
                    <div><dt>Divisão</dt><dd>${divisaoDe(motorista).join(' + ')}</dd></div>
                </dl>
                <div class="card-acoes">
                    <button type="button" class="btn-ghost" onclick="abrirDivisao(${motorista.id})">Dividir</button>
                    <button type="button" class="btn-ghost btn-perigo" onclick="apagarMotorista(${motorista.id})">Apagar</button>
                </div>
            `;

            listaMotoristas.appendChild(li);
        });
    }

    function renderizarAgendaFerias() {
        const tbody = document.querySelector('#tabelaAgendaBody');
        if (!tbody) return;

        const motoristas = lerStorage('motoristas');
        const agendamentos = lerStorage('agendamentos_ferias').filter(a => {
            const m = motoristas.find(x => x.id === a.id_motorista);
            return casaBusca(m ? m.nome : '');
        });

        tbody.innerHTML = '';

        if (agendamentos.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align: center;">Nenhum agendamento de férias encontrado.</td></tr>';
            return;
        }

        agendamentos.sort((a, b) => parseData(a.data_inicio) - parseData(b.data_inicio));
        const hoje = hojeSemHora();

        agendamentos.forEach(agendamento => {
            const motorista = motoristas.find(m => m.id === agendamento.id_motorista);
            const nomeMotorista = motorista ? escapeHtml(motorista.nome) : `Funcionário ID ${agendamento.id_motorista}`;

            const inicio = parseData(agendamento.data_inicio);
            const fim = parseData(agendamento.data_fim);

            const badge = (texto, tipo = '') => `<span class="badge ${tipo}">${texto}</span>`;

            let status = badge('Agendado', 'agendado');
            if (hoje >= inicio && hoje <= fim) status = badge('Em férias', 'ativo');
            else if (hoje > fim) status = badge('Concluído', 'concluido');

            if (agendamento.fora_do_prazo && hoje <= fim) status += badge('Fora do prazo', 'alerta');
            if (hoje < inicio && !inicioPermitido(inicio)) status += badge('Início irregular', 'alerta');

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${nomeMotorista}</td>
                <td><span>${formatarBR(inicio)}<small>retorna ${formatarBR(somarDias(fim, 1))}</small></span></td>
                <td>${duracao(agendamento)}${agendamento.partes > 1 ? ` (${agendamento.parte}/${agendamento.partes})` : ''}</td>
                <td><span class="badges">${status}</span></td>
                <td>
                    <button type="button" class="btn-ghost" onclick="solicitarAlteracaoData(${agendamento.id})">Alterar data</button>
                </td>
            `;

            tbody.appendChild(tr);
        });
    }

    // Fluxo único: agenda -> recalcula saldos -> redesenha a tela
    function atualizarTela() {
        agendarFeriasAutomatico();
        atualizarSaldos();
        carregarMotoristas();
        renderizarAgendaFerias();
        renderizarResumo();
    }

    function renderizarResumo() {
        const painel = document.querySelector('#bento');
        if (!painel) return;

        const hoje = hojeSemHora();
        const motoristas = lerStorage('motoristas');
        const ags = lerStorage('agendamentos_ferias');
        const fora = ags.filter(a => parseData(a.data_inicio) <= hoje && parseData(a.data_fim) >= hoje);
        const proximo = ags.filter(a => parseData(a.data_inicio) > hoje)
            .sort((a, b) => a.data_inicio.localeCompare(b.data_inicio))[0];
        const nome = proximo && motoristas.find(m => m.id === proximo.id_motorista)?.nome;

        const icone = desenho =>
            `<svg class="icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${desenho}</svg>`;
        const ICONES = {
            agenda: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
            pessoas: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6"/>',
            sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/>'
        };
        const bloco = (rotulo, valor, desenho, classe) =>
            `<div class="bloco ${classe}">${icone(ICONES[desenho])}<div><span>${rotulo}</span><strong>${valor}</strong></div></div>`;

        painel.innerHTML =
            bloco(proximo ? `Próxima saída: ${formatarBR(parseData(proximo.data_inicio))}` : 'Próxima saída',
                  nome ? escapeHtml(nome) : 'Nenhuma', 'agenda', 'destaque') +
            bloco('Funcionários', motoristas.length, 'pessoas', 'azul') +
            bloco('De férias hoje', fora.length, 'sol', 'laranja');
    }

    // ===== MODAIS =====
    window.solicitarAlteracaoData = function (idAgendamento) {
        const agendamento = lerStorage('agendamentos_ferias').find(a => a.id === Number(idAgendamento));

        if (!agendamento) {
            alert('Agendamento não encontrado!');
            return;
        }

        document.querySelector('#modalAgendamentoId').value = idAgendamento;
        document.querySelector('#modalNovaData').value = agendamento.data_inicio.substring(0, 10);
        document.querySelector('#modalAlterarData').style.display = 'flex';
    };

    window.fecharModalAlterarData = function () {
        document.querySelector('#modalAlterarData').style.display = 'none';
    };

    const modal = document.querySelector('#modalCadastroMotorista');
    const btnCadastrar = document.getElementById('btnCadastrarMotorista');

    btnCadastrar.addEventListener('click', () => {
        modal.style.display = 'flex';
    });

    window.addEventListener('click', (e) => {
        if (e.target === modal) {
            modal.style.display = 'none';
        }
    });

    // ===== FORMULÁRIOS =====
    const form = document.querySelector('form.cadastro-motorista');
    form.addEventListener('submit', (event) => {
        event.preventDefault();

        const nome = document.querySelector('#nome').value;
        const dataAdmissao = document.querySelector('#data_admissao').value;
        const feriasEmDia = document.querySelector('#ferias_em_dia').checked;

        const divisao = lerDivisao(document.querySelector('#divisao').value);
        const erro = erroDivisao(divisao);
        if (erro) {
            alert(erro);
            return;
        }

        salvarMotorista(nome, dataAdmissao, feriasEmDia, divisao);

        form.reset();
        modal.style.display = 'none';
    });

    const formModal = document.querySelector('#formAlterarData');
    if (formModal) {
        formModal.addEventListener('submit', (e) => {
            e.preventDefault();
            const id = document.querySelector('#modalAgendamentoId').value;
            const novaData = document.querySelector('#modalNovaData').value;

            alterarDataInicioFerias(id, novaData);
        });
    }

    // ===== DIVISÃO POR FUNCIONÁRIO =====
    const modalDivisao = document.querySelector('#modalDivisao');

    window.abrirDivisao = function (id) {
        const m = obterMotoristaPorId(id);
        if (!m) return;
        document.querySelector('#divisaoId').value = m.id;
        document.querySelector('#novaDivisao').value = divisaoDe(m).join('+');
        modalDivisao.style.display = 'flex';
    };

    document.querySelector('#formDivisao').addEventListener('submit', e => {
        e.preventDefault();
        const id = Number(document.querySelector('#divisaoId').value);
        const divisao = lerDivisao(document.querySelector('#novaDivisao').value);
        const erro = erroDivisao(divisao);
        if (erro) return alert(erro);
        if (!confirm('As férias ainda não iniciadas desse funcionário serão reagendadas, inclusive datas alteradas à mão. Continuar?')) return;

        const motoristas = lerStorage('motoristas');
        motoristas.find(m => m.id === id).divisao = divisao;
        salvarStorage('motoristas', motoristas);
        liberarNaoIniciados(id);
        modalDivisao.style.display = 'none';
        atualizarTela();
    });

    // ===== TELA DE REGRAS =====
    const modalRegras = document.querySelector('#modalRegras');
    const formRegras = document.querySelector('#formRegras');
    const camposNumericos = Object.keys(REGRAS_PADRAO).filter(k => typeof REGRAS_PADRAO[k] === 'number');
    const caixasFolga = [...formRegras.querySelectorAll('input[name="folga"]')];
    const preencherRegras = r => {
        camposNumericos.forEach(k => formRegras.elements[k].value = r[k]);
        caixasFolga.forEach(c => c.checked = r.folgas.includes(Number(c.value)));
        formRegras.elements.feriados.value = r.feriados;
    };

    document.querySelector('#btnRegras').addEventListener('click', () => {
        preencherRegras(REGRAS);
        modalRegras.style.display = 'flex';
    });
    document.querySelector('#btnRegrasPadrao').addEventListener('click', () => preencherRegras(REGRAS_PADRAO));

    formRegras.addEventListener('submit', e => {
        e.preventDefault();
        const novas = {};
        camposNumericos.forEach(k => novas[k] = Number(formRegras.elements[k].value));
        novas.folgas = caixasFolga.filter(c => c.checked).map(c => Number(c.value));
        novas.feriados = formRegras.elements.feriados.value.trim();
        // precisa sobrar um dia da semana seguido de dois dias sem folga
        if (![0, 1, 2, 3, 4, 5, 6].some(d => [0, 1, 2].every(i => !novas.folgas.includes((d + i) % 7)))) {
            return alert('Com essas folgas nenhum dia pode iniciar férias. Desmarque alguma.');
        }
        if (novas.minDemais > novas.minMaior || novas.minMaior > novas.total) {
            return alert('Confira os mínimos: menor parte <= parte principal <= total de dias.');
        }
        if (!confirm('As férias ainda não iniciadas serão reagendadas, inclusive datas alteradas à mão. Divisões que não couberem nas novas regras voltam a ser um período só. Continuar?')) return;

        liberarNaoIniciados(); // antes de trocar as regras
        REGRAS = novas;
        salvarStorage('regras_ferias', REGRAS);

        const motoristas = lerStorage('motoristas');
        motoristas.forEach(m => m.divisao = divisaoDe(m));
        salvarStorage('motoristas', motoristas);
        modalRegras.style.display = 'none';
        atualizarTela();
    });

    // ===== APAGAR MOTORISTA =====
    window.apagarMotorista = function (idMotorista) {
        const motorista = obterMotoristaPorId(idMotorista);
        if (!motorista) return;

        if (!confirm(`Apagar ${motorista.nome} e todas as férias agendadas dele? Essa ação não pode ser desfeita.`)) return;

        salvarStorage('motoristas', lerStorage('motoristas').filter(m => m.id !== motorista.id));
        salvarStorage('agendamentos_ferias', lerStorage('agendamentos_ferias').filter(a => a.id_motorista !== motorista.id));
        atualizarTela();
    };

    // ===== PESQUISA POR NOME =====
    // Usa o campo #busca-motorista se existir no HTML; senão cria um acima da lista.
    let campoBusca = document.querySelector('#busca-motorista');
    if (!campoBusca) {
        const lista = document.querySelector('#lista-motoristas');
        campoBusca = document.createElement('input');
        campoBusca.type = 'search';
        campoBusca.id = 'busca-motorista';
        campoBusca.className = 'busca-motorista';
        campoBusca.placeholder = '🔍 Pesquisar funcionário pelo nome...';
        campoBusca.setAttribute('aria-label', 'Pesquisar funcionário pelo nome');
        campoBusca.style.cssText = 'width:100%;padding:10px 12px;margin-bottom:12px;box-sizing:border-box;';
        lista.parentNode.insertBefore(campoBusca, lista);
    }
    campoBusca.addEventListener('input', () => {
        termoBusca = campoBusca.value;
        carregarMotoristas();
        renderizarAgendaFerias();
    });

    // ===== INÍCIO =====
    atualizarTela();

});