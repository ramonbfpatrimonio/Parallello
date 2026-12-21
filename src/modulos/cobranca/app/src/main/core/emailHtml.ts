// ============================================================
// E-MAIL DO CLIENTE EM HTML, no mesmo layout do e-mail dos vendedores:
// o texto continua o mesmo (o que o operador vê e edita); só a apresentação muda.
//  - blocos "Título / Documento / Vencimento / Valor..." viram uma tabela
//  - "*** TÍTULOS ... ***" vira a faixa de título azul, e "Subtotal" a última linha da tabela
//  - linhas "- item" viram lista; linhas em MAIÚSCULAS viram subtítulo
//  - o rodapé (contato, dados bancários, PIX) vai numa caixa cinza
// ============================================================

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const TD = 'padding:5px 8px;border-bottom:1px solid #eee';
const TH = 'padding:6px 8px';
const FAIXA = 'font-size:15px;margin:22px 0 6px;padding:6px 10px;background:#eef3f9;border-left:4px solid #2f5d8a';
const SEPARADOR = /^-{5,}\s*$/;

type Campo = 'documento' | 'nf' | 'vencimento' | 'original' | 'dias' | 'encargos' | 'valor';
const CAMPOS: { campo: Campo; titulo: string; alinha: string; padrao: RegExp }[] = [
  { campo: 'documento', titulo: 'Documento', alinha: 'left', padrao: /^(t[íi]tulo\s*\/\s*)?documento$/i },
  { campo: 'nf', titulo: 'Nota fiscal', alinha: 'center', padrao: /^nota fiscal$/i },
  { campo: 'vencimento', titulo: 'Vencimento', alinha: 'center', padrao: /^(data de )?vencimento$/i },
  { campo: 'dias', titulo: 'Atraso', alinha: 'center', padrao: /^dias em atraso$/i },
  { campo: 'original', titulo: 'Valor do título', alinha: 'right', padrao: /^valor original$/i },
  { campo: 'encargos', titulo: 'Juros e multa', alinha: 'right', padrao: /^juros e multa$/i },
  { campo: 'valor', titulo: 'Valor total', alinha: 'right', padrao: /^valor( atualizado)?$/i },
];

function campoDaLinha(linha: string): { campo: Campo; valor: string } | null {
  const m = /^([^:]{3,40}):\s*(.*)$/.exec(linha.trim());
  if (!m) return null;
  const c = CAMPOS.find((x) => x.padrao.test(m[1].trim()));
  return c ? { campo: c.campo, valor: m[2].trim() } : null;
}

const ehInicioBloco = (linha: string) => campoDaLinha(linha)?.campo === 'documento';
const ehMaiusculas = (l: string) => l.length >= 4 && l.length <= 70 && /[A-ZÀ-Ú]/.test(l) && l === l.toUpperCase() && !/[:@]/.test(l.replace(/:$/, ''));

function tabela(blocos: Partial<Record<Campo, string>>[], subtotal: string | null): string {
  const cols = CAMPOS.filter((c) => blocos.some((b) => b[c.campo]));
  const cab = cols.map((c) => `<th style="${TH};text-align:${c.alinha}">${c.titulo}</th>`).join('');
  const linhas = blocos.map((b) => `<tr>${cols.map((c) => {
    let v = b[c.campo] ?? '';
    if (c.campo === 'dias' && /^\d+$/.test(v)) v = `${v} dias`;
    const peso = c.campo === 'valor' ? ';font-weight:700' : c.campo === 'documento' ? ';font-weight:600' : '';
    return `<td style="${TD};text-align:${c.alinha}${peso}">${esc(v.replace(/\s*dias\s+dias$/i, ' dias')) || '-'}</td>`;
  }).join('')}</tr>`).join('');
  const sub = subtotal
    ? `<tr style="background:#f7f8fa"><td style="${TD};font-weight:600" colspan="${Math.max(1, cols.length - 1)}">Subtotal</td><td style="${TD};text-align:right;font-weight:700">${esc(subtotal)}</td></tr>`
    : '';
  return `<table style="border-collapse:collapse;width:100%;font-size:13px;margin:6px 0 12px"><thead><tr style="background:#e9edf2;text-align:left">${cab}</tr></thead><tbody>${linhas}${sub}</tbody></table>`;
}

/** Corpo principal (sem o rodapé). */
function corpoHtml(texto: string): string {
  const linhas = texto.split('\n');
  const out: string[] = [];
  let par: string[] = [];
  let lista: string[] = [];
  const fecharPar = () => { if (par.length) { out.push(`<p style="margin:0 0 10px">${par.map(esc).join('<br>')}</p>`); par = []; } };
  const fecharLista = () => { if (lista.length) { out.push(`<ul style="margin:0 0 10px;padding-left:22px">${lista.map((x) => `<li style="margin:2px 0">${esc(x)}</li>`).join('')}</ul>`); lista = []; } };
  const fecharTudo = () => { fecharPar(); fecharLista(); };

  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i].trim();
    if (!l || SEPARADOR.test(l)) { fecharTudo(); continue; }

    // bloco(s) de títulos seguidos: uma tabela só
    if (ehInicioBloco(l)) {
      fecharTudo();
      const blocos: Partial<Record<Campo, string>>[] = [];
      let atual: Partial<Record<Campo, string>> | null = null;
      let j = i;
      for (; j < linhas.length; j++) {
        const lj = linhas[j].trim();
        if (!lj || SEPARADOR.test(lj)) continue;
        const c = campoDaLinha(lj);
        if (!c) break;
        if (c.campo === 'documento' || !atual) { atual = {}; blocos.push(atual); }
        atual[c.campo] = c.valor;
      }
      let subtotal: string | null = null;
      const prox = linhas[j]?.trim() ?? '';
      const ms = /^subtotal:\s*(.+)$/i.exec(prox);
      if (ms) { subtotal = ms[1].trim(); j++; }
      out.push(tabela(blocos, subtotal));
      i = j - 1;
      continue;
    }

    // "*** TÍTULOS VENCIDOS DE 1 A 30 DIAS ***": faixa de título como a das empresas no e-mail do vendedor
    const mf = /^\*{2,}\s*(.+?)\s*\*{2,}$/.exec(l);
    if (mf) { fecharTudo(); out.push(`<h3 style="${FAIXA}">${esc(mf[1])}</h3>`); continue; }

    if (/^[-•]\s+/.test(l)) { fecharPar(); lista.push(l.replace(/^[-•]\s+/, '')); continue; }
    fecharLista();

    if (ehMaiusculas(l)) { fecharPar(); out.push(`<p style="margin:14px 0 6px;font-weight:700;color:#2f5d8a">${esc(l)}</p>`); continue; }

    const mst = /^subtotal:\s*(.+)$/i.exec(l);
    if (mst) { fecharPar(); out.push(`<p style="margin:0 0 10px;text-align:right"><b>Subtotal: ${esc(mst[1])}</b></p>`); continue; }

    par.push(l);
  }
  fecharTudo();
  return out.join('\n');
}

/** Rodapé: contato, dados bancários e PIX numa caixa cinza. */
function rodapeHtml(texto: string): string {
  const out: string[] = [];
  for (const bruta of texto.split('\n')) {
    const l = bruta.trim();
    if (!l || SEPARADOR.test(l)) continue;
    if (/^(CONTATO DO FINANCEIRO|DADOS BANC[ÁA]RIOS|PIX)\b/.test(l) && !/^PIX Copia e Cola/i.test(l)) {
      out.push(`<div style="margin:10px 0 4px;font-weight:700;color:#2f5d8a">${esc(l)}</div>`);
      continue;
    }
    if (/^PIX Copia e Cola/i.test(l)) { out.push(`<div style="margin:10px 0 4px;font-weight:700;color:#2f5d8a">${esc(l)}</div>`); continue; }
    if (/^[0-9A-Z]{20,}$/i.test(l.replace(/[.\-/*:]/g, '')) && l.length > 40 && !/\s/.test(l)) {
      out.push(`<div style="font-family:Consolas,monospace;font-size:12px;word-break:break-all;background:#fff;border:1px solid #e3e6ea;padding:6px 8px;border-radius:4px">${esc(l)}</div>`);
      continue;
    }
    const m = /^([^:]{2,30}):\s*(.+)$/.exec(l);
    out.push(m ? `<div>${esc(m[1])}: <b>${esc(m[2])}</b></div>` : `<div>${esc(l)}</div>`);
  }
  return out.length ? `<div style="margin-top:18px;padding:10px 14px;background:#f7f8fa;border:1px solid #e3e6ea;border-radius:6px;font-size:13px;color:#333">${out.join('')}</div>` : '';
}

/** Texto do e-mail do cliente → HTML no layout do e-mail dos vendedores. */
export function emailClienteHtml(corpo: string): string {
  const t = String(corpo ?? '').replace(/\r\n?/g, '\n');
  // o rodapé começa no separador seguido de "CONTATO DO FINANCEIRO"
  const m = /\n-{5,}\s*\n\s*CONTATO DO FINANCEIRO/i.exec(t);
  const principal = m ? t.slice(0, m.index) : t;
  const rodape = m ? t.slice(m.index) : '';
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#222;max-width:920px">${corpoHtml(principal)}${rodapeHtml(rodape)}</div>`;
}
