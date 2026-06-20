// Calculadora de Finiquito Laboral — Chile
// Basada en el Código del Trabajo: Arts. 159 a 178 (término de contrato e indemnizaciones)
// y Arts. 67 a 73 (feriado anual y feriado proporcional).

const CLP = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
const NUM = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });

const TOPE_UF_INDEMNIZACION = 90;
const TOPE_ANIOS_INDEMNIZACION = 11;

// ---------- Utilidades de fecha ----------

function parseDate(value) {
  // value viene de <input type="date"> en formato YYYY-MM-DD
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addYears(date, n) {
  const d = new Date(date);
  d.setFullYear(d.getFullYear() + n);
  return d;
}

function addMonths(date, n) {
  const d = new Date(date);
  d.setMonth(d.getMonth() + n);
  return d;
}

function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

function daysBetween(a, b) {
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

function formatYMD(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatFechaLarga(date) {
  return date.toLocaleDateString('es-CL');
}

// ---------- Cálculo de años/meses de servicio ----------

// Cuenta años completos por aniversario (sin redondeo) y devuelve la fecha del último aniversario cumplido.
function aniosCompletos(start, end) {
  let years = 0;
  let cursor = new Date(start);
  while (true) {
    const next = addYears(cursor, 1);
    if (next <= end) {
      cursor = next;
      years++;
    } else {
      break;
    }
  }
  return { years, lastAnniversary: cursor };
}

// Indemnización por años de servicio (Art. 163): año y fracción superior a 6 meses cuenta como año completo.
function aniosParaIndemnizacion(start, end, exentoTope) {
  const { years, lastAnniversary } = aniosCompletos(start, end);
  const marcaSeisMeses = addMonths(lastAnniversary, 6);
  const fraccionSuperiorASeisMeses = marcaSeisMeses <= end;
  const aniosBrutos = years + (fraccionSuperiorASeisMeses ? 1 : 0);
  const aniosTopados = exentoTope ? aniosBrutos : Math.min(aniosBrutos, TOPE_ANIOS_INDEMNIZACION);
  return { aniosBrutos, aniosTopados, aplicoTope: !exentoTope && aniosBrutos > TOPE_ANIOS_INDEMNIZACION };
}

// Meses completos (por aniversario mensual) y días restantes entre dos fechas, sin redondear.
function mesesCompletosYResto(start, end) {
  let meses = 0;
  let cursor = new Date(start);
  while (true) {
    const next = addMonths(cursor, 1);
    if (next <= end) {
      cursor = next;
      meses++;
    } else {
      break;
    }
  }
  return { meses, dias: daysBetween(cursor, end) };
}

// Meses para indemnización por tiempo servido (obra/faena): fracción superior a 15 días cuenta como mes completo.
function mesesParaTiempoServido(start, end) {
  const { meses, dias } = mesesCompletosYResto(start, end);
  return dias > 15 ? meses + 1 : meses;
}

// ---------- Feriado: días hábiles -> días corridos, con calendario de feriados reales ----------

const cacheFeriados = new Map();

// Consulta la API pública de feriados legales de Chile (api.boostr.cl) para los años indicados.
// Devuelve { set: Set<'YYYY-MM-DD'>, fallo: boolean } — fallo=true si no se pudo obtener el calendario de algún año.
async function obtenerFeriadosParaAnios(anios) {
  const set = new Set();
  let fallo = false;
  for (const anio of anios) {
    if (!cacheFeriados.has(anio)) {
      try {
        const resp = await fetch(`https://api.boostr.cl/holidays/${anio}.json`);
        if (!resp.ok) throw new Error('status ' + resp.status);
        const data = await resp.json();
        cacheFeriados.set(anio, (data.data || []).map(h => h.date));
      } catch (err) {
        cacheFeriados.set(anio, null);
      }
    }
    const lista = cacheFeriados.get(anio);
    if (lista === null) {
      fallo = true;
      continue;
    }
    lista.forEach(f => set.add(f));
  }
  return { set, fallo };
}

// Art. 69: el día sábado siempre es inhábil para efectos del feriado. El domingo y los feriados legales también lo son.
function esHabilFeriado(date, feriadosSet) {
  const dow = date.getDay(); // 0 = domingo, 6 = sábado
  if (dow === 0 || dow === 6) return false;
  return !feriadosSet.has(formatYMD(date));
}

// Convierte días hábiles de feriado en días corridos a indemnizar, contando desde el día siguiente
// al término del contrato y agregando los sábados, domingos y feriados que caigan en el período (Art. 73).
function habilesACorridos(diasHabilesDecimal, fechaInicioConteo, feriadosSet) {
  const enteros = Math.floor(diasHabilesDecimal + 1e-9);
  const fraccion = diasHabilesDecimal - enteros;
  let cursor = new Date(fechaInicioConteo);
  let corridos = 0;
  let habilesContados = 0;
  let salvaguarda = 0;
  while (habilesContados < enteros && salvaguarda < 3650) {
    corridos++;
    if (esHabilFeriado(cursor, feriadosSet)) habilesContados++;
    cursor = addDays(cursor, 1);
    salvaguarda++;
  }
  return { diasCorridos: corridos + fraccion, fechaFinal: cursor };
}

// Valor diario para el pago del feriado proporcional.
// Jornada completa: remuneración íntegra (Art. 71) / 30.
// Jornada parcial: según la forma de pago pactada (Art. 71, dictámenes DT).
function calcularValorDiarioFeriado(input, remuneracionIntegra, diasFeriadoBase) {
  if (input.tipoJornada !== 'parcial') {
    return { valor: remuneracionIntegra / 30, nota: 'remuneración íntegra ÷ 30' };
  }
  switch (input.formaPagoParcial) {
    case 'semanal':
      return { valor: input.montoParcial / 7, nota: 'sueldo semanal ÷ 7' };
    case 'quincenal':
      return { valor: input.montoParcial / 15, nota: 'sueldo quincenal ÷ 15' };
    case 'dia':
    case 'hora': {
      const valorSemanal = input.valorUnitarioParcial * input.unidadesSemanalesParcial;
      const remuneracionIntegraSemana = valorSemanal * 3;
      const divisor = diasFeriadoBase * 1.4; // 15 días hábiles + 6 inhábiles = 21; 20 + 8 = 28
      return {
        valor: remuneracionIntegraSemana / divisor,
        nota: `valor semanal (${CLP.format(valorSemanal)}) × 3 ÷ ${NUM.format(divisor)} días`
      };
    }
    default: // mensual: igual que jornada completa
      return { valor: remuneracionIntegra / 30, nota: 'sueldo mensual ÷ 30' };
  }
}

// ---------- Lógica de causales ----------

const CAUSALES_CON_INDEMNIZACION_ANIOS = new Set(['161-1', '161-2', '161bis', '163bis', '171']);
const CAUSALES_CON_AVISO_PREVIO_OPCIONAL = new Set(['161-1', '161-2', '161bis', '171']);

function actualizarVisibilidadCampos() {
  const causal = document.getElementById('causal').value;
  document.getElementById('avisoPrevioWrap').classList.toggle('hidden', !CAUSALES_CON_AVISO_PREVIO_OPCIONAL.has(causal));
  document.getElementById('obraFaenaWrap').classList.toggle('hidden', causal !== '159-5');
}

function actualizarVisibilidadRemuneracion() {
  const esVariable = document.getElementById('esVariable').checked;
  document.getElementById('remFijaWrap').classList.toggle('hidden', esVariable);
  document.getElementById('remVariableWrap').classList.toggle('hidden', !esVariable);
}

function actualizarVisibilidadJornada() {
  const tipo = document.getElementById('tipoJornada').value;
  const forma = document.getElementById('formaPagoParcial').value;
  const esParcial = tipo === 'parcial';
  document.getElementById('jornadaParcialWrap').classList.toggle('hidden', !esParcial);

  const requiereMonto = esParcial && (forma === 'semanal' || forma === 'quincenal');
  const requiereUnitario = esParcial && (forma === 'dia' || forma === 'hora');

  document.getElementById('montoParcialWrap').classList.toggle('hidden', !requiereMonto);
  document.getElementById('unitarioParcialWrap').classList.toggle('hidden', !requiereUnitario);

  if (requiereMonto) {
    document.getElementById('montoParcialLabel').textContent = forma === 'semanal'
      ? 'Sueldo semanal pactado (CLP)'
      : 'Sueldo quincenal pactado (CLP)';
  }
  if (requiereUnitario) {
    const esDia = forma === 'dia';
    document.getElementById('valorUnitarioParcialLabel').textContent = esDia ? 'Valor por día trabajado (CLP)' : 'Valor por hora trabajada (CLP)';
    document.getElementById('unidadesSemanalesParcialLabel').textContent = esDia ? 'Días trabajados a la semana' : 'Horas trabajadas a la semana';
  }
}

// ---------- Obtención del valor de la UF ----------

async function obtenerUFDeHoy() {
  const status = document.getElementById('ufStatus');
  status.textContent = 'Consultando valor de la UF...';
  try {
    const resp = await fetch('https://mindicador.cl/api/uf');
    if (!resp.ok) throw new Error('Respuesta no válida del servicio de indicadores');
    const data = await resp.json();
    const serie = data.serie && data.serie[0];
    if (!serie) throw new Error('Sin datos de UF disponibles');
    document.getElementById('valorUF').value = serie.valor.toFixed(2);
    const fecha = new Date(serie.fecha).toLocaleDateString('es-CL');
    status.textContent = `UF al ${fecha}: ${CLP.format(serie.valor)}`;
  } catch (err) {
    status.textContent = 'No se pudo obtener la UF automáticamente. Ingrese el valor manualmente (ver mindicador.cl o Banco Central).';
  }
}

// ---------- Cálculo principal ----------

function calcularFiniquito(input, feriadosInfo) {
  const {
    fechaInicio, fechaTermino, region, antes1981, aniosOtrosEmpleadores,
    esVariable, remuneracionFija, rem1, rem2, rem3, valorUF, gratificacionMensual,
    causal, obraDesde2019, avisoDado, recargo,
    diasFeriadoManual, diasTrabajadosMes, otrosHaberes
  } = input;

  const start = parseDate(fechaInicio);
  const end = parseDate(fechaTermino);
  const totalDias = daysBetween(start, end);

  // Hay DOS bases de cálculo distintas:
  //  - Base feriado (Art. 71): sueldo (o promedio de variables). EXCLUYE la gratificación,
  //    porque el Art. 42 letra e) la define separada del sueldo. Sin tope de 90 UF (Art. 73).
  //  - Base indemnización (Art. 172): "última remuneración mensual" = toda cantidad mensual,
  //    INCLUIDA la gratificación pagada mes a mes. Con tope de 90 UF.
  const remuneracionFeriado = esVariable ? (rem1 + rem2 + rem3) / 3 : remuneracionFija;
  const remuneracionIndemnizacion = remuneracionFeriado + (gratificacionMensual || 0);
  const topeCLP = TOPE_UF_INDEMNIZACION * valorUF;
  const remuneracionTopada = Math.min(remuneracionIndemnizacion, topeCLP);
  const seAplicoTopeRemuneracion = remuneracionIndemnizacion > topeCLP;
  const remuneracionDiaria = remuneracionFeriado / 30;

  const detalle = [];
  let total = 0;

  function agregar(label, monto, nota) {
    if (monto === 0) return;
    total += monto;
    detalle.push({ label, monto, nota });
  }

  // --- Indemnización por años de servicio (Art. 163) ---
  if (CAUSALES_CON_INDEMNIZACION_ANIOS.has(causal) && totalDias >= 365) {
    const { aniosBrutos, aniosTopados, aplicoTope } = aniosParaIndemnizacion(start, end, antes1981);
    let indemAnios = remuneracionTopada * aniosTopados;
    let factorIncremento = 1;
    let notaIncremento = '';
    if (causal === '161bis') {
      factorIncremento = 1.5;
      notaIncremento = ' + 50% por invalidez (Art. 161 bis)';
    }
    const recargoNum = parseFloat(recargo) || 0;
    if (recargoNum > 0) {
      factorIncremento *= (1 + recargoNum);
      notaIncremento += ` + ${Math.round(recargoNum * 100)}% recargo Art. 168`;
    }
    indemAnios *= factorIncremento;
    agregar(
      'Indemnización por años de servicio (Art. 163)',
      indemAnios,
      `${aniosTopados} año(s) computable(s) de ${aniosBrutos} años de servicio${aplicoTope ? ' (tope de 11 años aplicado)' : ''}${notaIncremento}`
    );
  } else if (CAUSALES_CON_INDEMNIZACION_ANIOS.has(causal) && totalDias < 365) {
    detalle.push({ label: 'Indemnización por años de servicio (Art. 163)', monto: 0, nota: 'No procede: el contrato debe haber estado vigente un año o más.' });
  }

  // --- Indemnización sustitutiva del aviso previo (Art. 162 / 163 bis) ---
  if (causal === '163bis') {
    agregar('Indemnización sustitutiva del aviso previo (Art. 163 bis N°2)', remuneracionTopada, 'Promedio de las últimas remuneraciones mensuales devengadas');
  } else if (CAUSALES_CON_AVISO_PREVIO_OPCIONAL.has(causal) && !avisoDado) {
    agregar('Indemnización sustitutiva del aviso previo (Art. 162)', remuneracionTopada, 'Equivalente a la última remuneración mensual devengada, por no darse aviso con 30 días de anticipación');
  }

  // --- Indemnización por tiempo servido, contratos por obra o faena (Art. 163 inciso 3°) ---
  if (causal === '159-5' && obraDesde2019 && totalDias >= 30) {
    const meses = mesesParaTiempoServido(start, end);
    const remDiariaTopada = Math.min(remuneracionDiaria, topeCLP / 30);
    agregar('Indemnización por tiempo servido — obra o faena (Art. 163 inciso 3°)', remDiariaTopada * 2.5 * meses, `2,5 días por cada uno de los ${meses} mes(es) trabajados y fracción superior a 15 días`);
  }

  // --- Feriado proporcional (Art. 73), con conversión días hábiles -> días corridos (Art. 69 y calendario real) ---
  const diasFeriadoBase = region === 'austral' ? 20 : 15;
  const aniosActuales = aniosCompletos(start, end).years;
  const aniosTotalesProgresivo = aniosActuales + Math.min(aniosOtrosEmpleadores || 0, 10);
  const diasProgresivos = aniosTotalesProgresivo >= 10 ? Math.floor((aniosTotalesProgresivo - 10) / 3) : 0;
  const diasFeriadoAnual = diasFeriadoBase + diasProgresivos;
  const factorMensual = diasFeriadoAnual / 12;

  let diasHabiles;
  let notaCalculoHabiles;
  if (diasFeriadoManual && diasFeriadoManual > 0) {
    diasHabiles = diasFeriadoManual;
    notaCalculoHabiles = `${NUM.format(diasHabiles)} día(s) hábil(es) informados manualmente`;
  } else {
    const { lastAnniversary } = aniosCompletos(start, end);
    const { meses, dias } = mesesCompletosYResto(lastAnniversary, end);
    diasHabiles = factorMensual * meses + (factorMensual / 30) * dias;
    notaCalculoHabiles = `${diasFeriadoAnual} días hábiles anuales (${diasFeriadoBase} base${diasProgresivos > 0 ? ' + ' + diasProgresivos + ' progresivo Art. 68' : ''}) ÷ 12 × (${meses} mes(es) y ${dias} día(s) desde la última anualidad)`;
  }

  const fechaInicioConteo = addDays(end, 1);
  const { diasCorridos, fechaFinal } = habilesACorridos(diasHabiles, fechaInicioConteo, feriadosInfo.set);
  const { valor: valorDiarioFeriado, nota: notaValorDiario } = calcularValorDiarioFeriado(input, remuneracionFeriado, diasFeriadoBase);
  const montoFeriado = diasCorridos * valorDiarioFeriado;

  let notaFeriado = `${notaCalculoHabiles} = ${NUM.format(diasHabiles)} día(s) hábil(es) → ${NUM.format(diasCorridos)} día(s) corridos contados desde el ${formatFechaLarga(fechaInicioConteo)} (incluye sábados, domingos y feriados) × ${CLP.format(valorDiarioFeriado)} (${notaValorDiario})`;
  if (feriadosInfo.fallo) {
    notaFeriado += ' — Aviso: no se pudo descargar el calendario de feriados para todos los años involucrados; solo se excluyeron sábados y domingos, por lo que el resultado podría estar levemente subestimado.';
  }
  agregar('Feriado proporcional (Art. 73)', montoFeriado, notaFeriado);

  // --- Remuneración pendiente del último mes ---
  if (diasTrabajadosMes > 0) {
    agregar('Remuneración pendiente del último mes', remuneracionDiaria * diasTrabajadosMes, `${diasTrabajadosMes} día(s) trabajados y no pagados`);
  }

  // --- Otros haberes pendientes ---
  if (otrosHaberes > 0) {
    agregar('Otros haberes pendientes', otrosHaberes, 'Comisiones, bonos, gratificación del mes u horas extra ya devengadas, informados manualmente');
  }

  return { detalle, total, remuneracionFeriado, remuneracionIndemnizacion, remuneracionTopada, seAplicoTopeRemuneracion, totalDias };
}

// ---------- Render ----------

const PALETA_DESGLOSE = ['#0b3d62', '#c8932b', '#1f7a5c', '#7a4fb5', '#b5544f', '#1c6ca3'];

function renderResultados(resultado) {
  const cont = document.getElementById('resultadoContenido');
  cont.innerHTML = '';

  const items = resultado.detalle.filter(item => item.monto > 0);

  if (items.length > 0 && resultado.total > 0) {
    const bar = document.createElement('div');
    bar.className = 'breakdown-bar';
    const legend = document.createElement('div');
    legend.className = 'breakdown-legend';

    items.forEach((item, i) => {
      const color = PALETA_DESGLOSE[i % PALETA_DESGLOSE.length];
      const pct = (item.monto / resultado.total) * 100;

      const seg = document.createElement('span');
      seg.style.width = pct + '%';
      seg.style.background = color;
      seg.title = `${item.label}: ${CLP.format(item.monto)}`;
      bar.appendChild(seg);

      const legendItem = document.createElement('div');
      legendItem.className = 'breakdown-legend-item';
      legendItem.innerHTML = `<span class="breakdown-legend-dot" style="background:${color}"></span>${item.label} (${NUM.format(pct)}%)`;
      legend.appendChild(legendItem);
    });

    cont.appendChild(bar);
    cont.appendChild(legend);
  }

  resultado.detalle.forEach(item => {
    const row = document.createElement('div');
    row.className = 'result-line';
    row.innerHTML = `
      <div class="label">${item.label}${item.nota ? `<small>${item.nota}</small>` : ''}</div>
      <div class="amount">${CLP.format(item.monto)}</div>
    `;
    cont.appendChild(row);
  });

  const totalRow = document.createElement('div');
  totalRow.className = 'result-line total';
  totalRow.innerHTML = `<div class="label">Total estimado del finiquito</div><div class="amount">${CLP.format(resultado.total)}</div>`;
  cont.appendChild(totalRow);

  if (resultado.seAplicoTopeRemuneracion) {
    const note = document.createElement('div');
    note.className = 'note-box';
    note.textContent = `La última remuneración mensual para indemnizaciones (${CLP.format(resultado.remuneracionIndemnizacion)}, incluida la gratificación mensual) supera las 90 UF, por lo que la indemnización por años de servicio y el aviso previo se calcularon sobre el tope legal de ${CLP.format(resultado.remuneracionTopada)} (Art. 172). El feriado proporcional no tiene este tope (Art. 73) y se calculó sobre el sueldo, sin gratificación.`;
    cont.appendChild(note);
  }

  document.getElementById('resultados').classList.remove('hidden');
  document.getElementById('resultados').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- Inicialización ----------

document.getElementById('causal').addEventListener('change', actualizarVisibilidadCampos);
document.getElementById('esVariable').addEventListener('change', actualizarVisibilidadRemuneracion);
document.getElementById('btnUF').addEventListener('click', obtenerUFDeHoy);
document.getElementById('tipoJornada').addEventListener('change', actualizarVisibilidadJornada);
document.getElementById('formaPagoParcial').addEventListener('change', actualizarVisibilidadJornada);

document.getElementById('finiquito-form').addEventListener('submit', async (e) => {
  e.preventDefault();

  const fechaInicio = document.getElementById('fechaInicio').value;
  const fechaTermino = document.getElementById('fechaTermino').value;
  if (!fechaInicio || !fechaTermino) {
    alert('Debe indicar la fecha de inicio y de término del contrato.');
    return;
  }
  if (parseDate(fechaTermino) < parseDate(fechaInicio)) {
    alert('La fecha de término no puede ser anterior a la fecha de inicio.');
    return;
  }

  const valorUF = parseFloat(document.getElementById('valorUF').value);
  if (!valorUF || valorUF <= 0) {
    alert('Debe indicar el valor de la UF del día de pago (use el botón "Obtener UF de hoy" o ingréselo manualmente).');
    return;
  }

  const input = {
    fechaInicio,
    fechaTermino,
    region: document.getElementById('region').value,
    antes1981: document.getElementById('antes1981').checked,
    aniosOtrosEmpleadores: parseFloat(document.getElementById('aniosOtrosEmpleadores').value) || 0,
    esVariable: document.getElementById('esVariable').checked,
    remuneracionFija: parseFloat(document.getElementById('remuneracionFija').value) || 0,
    rem1: parseFloat(document.getElementById('rem1').value) || 0,
    rem2: parseFloat(document.getElementById('rem2').value) || 0,
    rem3: parseFloat(document.getElementById('rem3').value) || 0,
    valorUF,
    gratificacionMensual: parseFloat(document.getElementById('gratificacionMensual').value) || 0,
    causal: document.getElementById('causal').value,
    obraDesde2019: document.getElementById('obraDesde2019').checked,
    avisoDado: document.getElementById('avisoDado').checked,
    recargo: document.getElementById('recargo').value,
    diasFeriadoManual: parseFloat(document.getElementById('diasFeriadoManual').value) || 0,
    diasTrabajadosMes: parseFloat(document.getElementById('diasTrabajadosMes').value) || 0,
    otrosHaberes: parseFloat(document.getElementById('otrosHaberes').value) || 0,
    tipoJornada: document.getElementById('tipoJornada').value,
    formaPagoParcial: document.getElementById('formaPagoParcial').value,
    montoParcial: parseFloat(document.getElementById('montoParcial').value) || 0,
    valorUnitarioParcial: parseFloat(document.getElementById('valorUnitarioParcial').value) || 0,
    unidadesSemanalesParcial: parseFloat(document.getElementById('unidadesSemanalesParcial').value) || 0
  };

  if (input.esVariable && input.rem1 === 0 && input.rem2 === 0 && input.rem3 === 0) {
    alert('Debe ingresar las remuneraciones de los últimos 3 meses.');
    return;
  }
  if (!input.esVariable && input.remuneracionFija === 0) {
    alert('Debe ingresar la última remuneración mensual.');
    return;
  }
  if (input.tipoJornada === 'parcial' && (input.formaPagoParcial === 'semanal' || input.formaPagoParcial === 'quincenal') && input.montoParcial === 0) {
    alert('Debe ingresar el sueldo semanal o quincenal pactado.');
    return;
  }
  if (input.tipoJornada === 'parcial' && (input.formaPagoParcial === 'dia' || input.formaPagoParcial === 'hora') && (input.valorUnitarioParcial === 0 || input.unidadesSemanalesParcial === 0)) {
    alert('Debe ingresar el valor por día/hora y las unidades semanales trabajadas.');
    return;
  }

  const submitBtn = document.querySelector('#finiquito-form button[type="submit"]');
  const textoOriginal = submitBtn.textContent;
  submitBtn.disabled = true;
  submitBtn.textContent = 'Calculando... (consultando feriados)';
  try {
    const anioTermino = parseDate(fechaTermino).getFullYear();
    const feriadosInfo = await obtenerFeriadosParaAnios([anioTermino, anioTermino + 1]);
    const resultado = calcularFiniquito(input, feriadosInfo);
    renderResultados(resultado);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = textoOriginal;
  }
});

// Estado inicial de visibilidad
actualizarVisibilidadCampos();
actualizarVisibilidadRemuneracion();
actualizarVisibilidadJornada();
