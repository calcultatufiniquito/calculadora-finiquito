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

function daysBetween(a, b) {
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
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

// Meses completos y fracción superior a 15 días (para indemnización por tiempo servido, obra/faena).
function mesesParaTiempoServido(start, end) {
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
  const diasRestantes = daysBetween(cursor, end);
  if (diasRestantes > 15) meses++;
  return meses;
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

function calcularFiniquito(input) {
  const {
    fechaInicio, fechaTermino, region, antes1981, aniosOtrosEmpleadores,
    esVariable, remuneracionFija, rem1, rem2, rem3, valorUF,
    causal, obraDesde2019, avisoDado, recargo,
    diasFeriadoManual, diasTrabajadosMes, otrosHaberes
  } = input;

  const start = parseDate(fechaInicio);
  const end = parseDate(fechaTermino);
  const totalDias = daysBetween(start, end);

  // Remuneración base (sin tope) y remuneración topada a 90 UF (Art. 172) para indemnizaciones.
  const remuneracionBase = esVariable ? (rem1 + rem2 + rem3) / 3 : remuneracionFija;
  const topeCLP = TOPE_UF_INDEMNIZACION * valorUF;
  const remuneracionTopada = Math.min(remuneracionBase, topeCLP);
  const seAplicoTopeRemuneracion = remuneracionBase > topeCLP;
  const remuneracionDiaria = remuneracionBase / 30;

  const detalle = [];
  let total = 0;

  function agregar(label, monto, nota) {
    if (monto === 0) return;
    total += monto;
    detalle.push({ label, monto, nota });
  }

  // --- Indemnización por años de servicio (Art. 163) ---
  let indemAnios = 0;
  if (CAUSALES_CON_INDEMNIZACION_ANIOS.has(causal) && totalDias >= 365) {
    const { aniosBrutos, aniosTopados, aplicoTope } = aniosParaIndemnizacion(start, end, antes1981);
    indemAnios = remuneracionTopada * aniosTopados;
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
  let indemAviso = 0;
  if (causal === '163bis') {
    indemAviso = remuneracionTopada;
    agregar('Indemnización sustitutiva del aviso previo (Art. 163 bis N°2)', indemAviso, 'Promedio de las últimas remuneraciones mensuales devengadas');
  } else if (CAUSALES_CON_AVISO_PREVIO_OPCIONAL.has(causal) && !avisoDado) {
    indemAviso = remuneracionTopada;
    agregar('Indemnización sustitutiva del aviso previo (Art. 162)', indemAviso, 'Equivalente a la última remuneración mensual devengada, por no darse aviso con 30 días de anticipación');
  }

  // --- Indemnización por tiempo servido, contratos por obra o faena (Art. 163 inciso 3°) ---
  if (causal === '159-5' && obraDesde2019 && totalDias >= 30) {
    const meses = mesesParaTiempoServido(start, end);
    const monto = remuneracionDiaria > topeCLP / 30 ? (topeCLP / 30) * 2.5 * meses : remuneracionDiaria * 2.5 * meses;
    agregar('Indemnización por tiempo servido — obra o faena (Art. 163 inciso 3°)', monto, `2,5 días por cada uno de los ${meses} mes(es) trabajados y fracción superior a 15 días`);
  }

  // --- Feriado proporcional (Art. 73) ---
  const diasFeriadoBase = region === 'austral' ? 20 : 15;
  let diasFeriado;
  let notaFeriado;
  if (diasFeriadoManual && diasFeriadoManual > 0) {
    diasFeriado = diasFeriadoManual;
    notaFeriado = 'Días informados manualmente';
  } else {
    const aniosActuales = aniosCompletos(start, end).years;
    const aniosTotalesProgresivo = aniosActuales + Math.min(aniosOtrosEmpleadores || 0, 10);
    const diasProgresivos = aniosTotalesProgresivo >= 10 ? Math.floor((aniosTotalesProgresivo - 10) / 3) : 0;
    const diasFeriadoAnual = diasFeriadoBase + diasProgresivos;
    const { lastAnniversary } = aniosCompletos(start, end);
    const diasDesdeUltimaAnualidad = daysBetween(lastAnniversary, end);
    diasFeriado = (diasDesdeUltimaAnualidad / 30) * (diasFeriadoAnual / 12);
    notaFeriado = `${diasFeriadoAnual} días de feriado anual (${diasFeriadoBase} base${diasProgresivos > 0 ? ' + ' + diasProgresivos + ' progresivo Art. 68' : ''}), proporcional a ${NUM.format(diasDesdeUltimaAnualidad)} días desde la última anualidad`;
  }
  const montoFeriado = diasFeriado * remuneracionDiaria;
  agregar('Feriado proporcional (Art. 73)', montoFeriado, `${NUM.format(diasFeriado)} día(s) — ${notaFeriado}`);

  // --- Remuneración pendiente del último mes ---
  if (diasTrabajadosMes > 0) {
    agregar('Remuneración pendiente del último mes', remuneracionDiaria * diasTrabajadosMes, `${diasTrabajadosMes} día(s) trabajados y no pagados`);
  }

  // --- Otros haberes pendientes ---
  if (otrosHaberes > 0) {
    agregar('Otros haberes pendientes', otrosHaberes, 'Comisiones, bonos u horas extra ya devengadas, informados manualmente');
  }

  return { detalle, total, remuneracionBase, remuneracionTopada, seAplicoTopeRemuneracion, totalDias };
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
    note.textContent = `La remuneración mensual (${CLP.format(resultado.remuneracionBase)}) supera las 90 UF, por lo que las indemnizaciones se calcularon sobre el tope legal de ${CLP.format(resultado.remuneracionTopada)} (Art. 172).`;
    cont.appendChild(note);
  }

  document.getElementById('resultados').classList.remove('hidden');
  document.getElementById('resultados').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- Inicialización ----------

document.getElementById('causal').addEventListener('change', actualizarVisibilidadCampos);
document.getElementById('esVariable').addEventListener('change', actualizarVisibilidadRemuneracion);
document.getElementById('btnUF').addEventListener('click', obtenerUFDeHoy);

document.getElementById('finiquito-form').addEventListener('submit', (e) => {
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
    causal: document.getElementById('causal').value,
    obraDesde2019: document.getElementById('obraDesde2019').checked,
    avisoDado: document.getElementById('avisoDado').checked,
    recargo: document.getElementById('recargo').value,
    diasFeriadoManual: parseFloat(document.getElementById('diasFeriadoManual').value) || 0,
    diasTrabajadosMes: parseFloat(document.getElementById('diasTrabajadosMes').value) || 0,
    otrosHaberes: parseFloat(document.getElementById('otrosHaberes').value) || 0
  };

  if (input.esVariable && input.rem1 === 0 && input.rem2 === 0 && input.rem3 === 0) {
    alert('Debe ingresar las remuneraciones de los últimos 3 meses.');
    return;
  }
  if (!input.esVariable && input.remuneracionFija === 0) {
    alert('Debe ingresar la última remuneración mensual.');
    return;
  }

  const resultado = calcularFiniquito(input);
  renderResultados(resultado);
});

// Estado inicial de visibilidad
actualizarVisibilidadCampos();
actualizarVisibilidadRemuneracion();
