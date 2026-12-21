// Cadastro dos textos prontos da Observação (Supervisão → Cadastros → Textos prontos).
import type { TextoPronto } from '../../shared/types.js';
import { chamar } from '../api.js';
import { comEspera, confirmar, h, modal, toast } from '../ui.js';

export async function cadastroTextosProntos(): Promise<void> {
  const inicial = await comEspera(() => chamar<TextoPronto[]>('textos:lista'));
  if (!inicial) return;
  let lista = inicial.map((x) => ({ ...x }));
  let mudou = false;
  const m = modal('Textos prontos da observação', { largura: '1000px' });
  const busca = h('input', { class: 'campo', placeholder: 'Filtrar por palavra ou categoria...', style: 'flex:1' }) as HTMLInputElement;
  const total = h('span', { class: 'cinza' });
  const area = h('div', { class: 'rolagem tp-editor', style: 'max-height:58vh' });
  const grupos = h('datalist', { id: 'tp-grupos' });
  const semAcento = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  const desenhar = () => {
    const nomes = [...new Set(lista.map((x) => x.grupo).filter(Boolean))];
    grupos.replaceChildren(...nomes.map((g) => h('option', { value: g })));
    const termos = semAcento(busca.value).split(/\s+/).filter(Boolean);
    const linhas = lista.map((x, i) => ({ x, i })).filter(({ x }) => { const a = semAcento(`${x.grupo} ${x.texto}`); return termos.every((t) => a.includes(t)); });
    total.textContent = `${lista.length} textos${termos.length ? ` · ${linhas.length} no filtro` : ''}`;
    area.replaceChildren(...linhas.map(({ x, i }) => {
      const g = h('input', { class: 'campo', value: x.grupo, list: 'tp-grupos', style: 'width:210px', placeholder: 'Categoria' }) as HTMLInputElement;
      const t = h('input', { class: 'campo', value: x.texto, style: 'flex:1', placeholder: 'Texto que vai para a observação' }) as HTMLInputElement;
      g.addEventListener('input', () => { lista[i].grupo = g.value; mudou = true; });
      t.addEventListener('input', () => { lista[i].texto = t.value; mudou = true; });
      t.addEventListener('blur', () => { t.value = t.value.toUpperCase(); lista[i].texto = t.value; });
      const mover = (d: number) => { const j = i + d; if (j < 0 || j >= lista.length) return; [lista[i], lista[j]] = [lista[j], lista[i]]; mudou = true; desenhar(); };
      return h('div', { class: 'tp-linha' }, g, t,
        h('button', { class: 'btn btn-mini', title: 'Subir', onclick: () => mover(-1) }, '↑'),
        h('button', { class: 'btn btn-mini', title: 'Descer', onclick: () => mover(1) }, '↓'),
        h('button', { class: 'btn btn-mini', title: 'Remover', onclick: () => { lista.splice(i, 1); mudou = true; desenhar(); } }, '✕'));
    }));
    if (!linhas.length) area.append(h('div', { class: 'vazio' }, 'Nenhum texto no filtro.'));
  };
  busca.addEventListener('input', desenhar);

  const novo = () => {
    const grupo = busca.value.trim() && lista.some((x) => x.grupo.toLowerCase() === busca.value.trim().toLowerCase()) ? lista.find((x) => x.grupo.toLowerCase() === busca.value.trim().toLowerCase())!.grupo : 'Outros';
    lista.push({ grupo, texto: '' }); mudou = true; busca.value = ''; desenhar();
    const ult = area.querySelectorAll('.tp-linha input:nth-child(2)'); (ult[ult.length - 1] as HTMLInputElement | undefined)?.focus();
    area.scrollTop = area.scrollHeight;
  };

  m.corpo.append(
    h('div', { class: 'ajuda', style: 'margin-bottom:8px' },
      'O operador clica no texto e ele entra na Observação. Marcas especiais: ',
      h('b', null, '{valor}'), ' = valor atual dos títulos; ', h('b', null, '__/__/____'), ' = Data prevista (o sistema marca Próxima cobrança = SIM e completa com a data); ',
      h('b', null, '______'), ' = o operador precisa completar (nome, telefone...). Não grava enquanto tiver ______.'),
    h('div', { class: 'barra-acoes', style: 'align-items:center;margin-bottom:8px;gap:8px' }, busca, total,
      h('button', { class: 'btn', onclick: novo }, '+ Novo texto'),
      h('button', { class: 'btn', onclick: async () => {
        if (!(await confirmar('Apagar a lista atual e voltar para os textos padrão do sistema?', 'Restaurar padrão'))) return;
        const r = await comEspera(() => chamar<string>('textos:restaurar'));
        if (!r) return;
        toast(r, 'ok');
        const l = await chamar<TextoPronto[]>('textos:lista').catch(() => null);
        if (l) { lista = l.map((x) => ({ ...x })); mudou = false; desenhar(); }
      } }, 'Restaurar padrão')),
    grupos, area);

  const salvar = h('button', { class: 'btn btn-verde' }, 'SALVAR');
  salvar.addEventListener('click', async () => {
    const r = await comEspera(() => chamar<string>('textos:salvar', lista.filter((x) => x.texto.trim())), 'Gravando...');
    if (r) { toast(r, 'ok'); mudou = false; m.fechar(); }
  });
  m.rodape.append(h('button', { class: 'btn', onclick: async () => { if (!mudou || await confirmar('Sair sem gravar as alterações?', 'Textos prontos')) m.fechar(); } }, 'FECHAR'), salvar);
  desenhar();
}
