// Página do link de autoatendimento (HTML único, sem arquivos externos, feita para celular).
import type { DadosPortal } from './portal';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function paginaExpirada(empresa: string): string {
  return base(empresa, `<main class="vazio"><h1>Este link expirou</h1><p>Por segurança, os links de pagamento valem por alguns dias. Peça um novo ao nosso financeiro.</p></main>`, '');
}

export function paginaPortal(d: DadosPortal, token: string): string {
  const corpo = `
<header class="topo"><div class="emp">${esc(d.empresa || 'Financeiro')}</div><div class="sub">Pagamento e negociação</div></header>
<main>
  <section class="ola">
    <h1>Olá${d.cliente ? `, ${esc(d.cliente)}` : ''}</h1>
    <p>${esc(d.mensagem)}</p>
  </section>
  ${d.titulos.length ? `
  <section>
    <div class="cab-lista"><h2>Títulos em aberto</h2><label class="todos"><input type="checkbox" id="todos" checked> todos</label></div>
    <ul class="titulos" id="lista"></ul>
  </section>
  <section class="acoes" id="acoes">
    <div class="total"><span>Total selecionado</span><strong id="total">R$ 0,00</strong></div>
    <button class="bt pri" id="btPix">Pagar com PIX</button>
    ${d.acordo.permitido ? '<button class="bt" id="btParcelar">Parcelar</button>' : ''}
  </section>` : '<section class="vazio"><p>Não encontramos títulos em aberto. Obrigado!</p></section>'}
  <section class="msg">
    <h2>Fale com a gente</h2>
    <textarea id="txtMsg" rows="3" placeholder="Ex.: já paguei, quero falar sobre um título, preciso de mais prazo..."></textarea>
    <button class="bt" id="btMsg">Enviar mensagem</button>
  </section>
</main>
<div class="fundo" id="fundo" hidden><div class="caixa" id="caixa" role="dialog" aria-modal="true"></div></div>
<footer>Ambiente seguro do financeiro${d.empresa ? ` · ${esc(d.empresa)}` : ''}</footer>`;
  const script = `
const T=${JSON.stringify(d.titulos)}, AC=${JSON.stringify(d.acordo)}, TK=${JSON.stringify(token)};
const $=(s)=>document.querySelector(s); const fmt=(v)=>v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const sel=new Set(T.filter(t=>!t.pix).map(t=>t.doc));
function lista(){const ul=$('#lista'); if(!ul)return; ul.innerHTML='';
 for(const t of T){const li=document.createElement('li'); li.className='tit'+(t.pix?' pago':'');
  li.innerHTML='<label><input type="checkbox" '+(sel.has(t.doc)?'checked':'')+(t.pix?' disabled':'')+'><span class="dados"><span class="doc">'+t.doc+'</span><span class="venc">'+(t.dias>0?'Venceu em '+t.venc+' · '+t.dias+' dia(s)':'Vence em '+t.venc)+'</span>'+(t.pix?'<span class="pix">'+t.pix+' · em processamento</span>':'')+(t.juros+t.multa>0?'<span class="enc">Original '+fmt(t.valor)+' + juros/multa '+fmt(t.juros+t.multa)+'</span>':'')+'</span><span class="val">'+fmt(t.atual)+'</span></label>';
  li.querySelector('input').onchange=(e)=>{e.target.checked?sel.add(t.doc):sel.delete(t.doc); total();}; ul.appendChild(li);}
 total();}
function total(){const v=T.filter(t=>sel.has(t.doc)).reduce((a,t)=>a+t.atual,0); if($('#total'))$('#total').textContent=fmt(v);
 ['#btPix','#btParcelar'].forEach(b=>{if($(b))$(b).disabled=!sel.size}); if($('#todos'))$('#todos').checked=sel.size===T.filter(t=>!t.pix).length;}
async function api(rota,dados){const r=await fetch('/pagar/'+TK+'/'+rota,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(dados||{})});const j=await r.json().catch(()=>({erro:'Falha de comunicação.'})); if(!r.ok||j.erro)throw new Error(j.erro||'Não foi possível concluir.'); return j;}
function abrir(html){$('#caixa').innerHTML='<button class="x" aria-label="Fechar">×</button>'+html; $('#fundo').hidden=false; $('#caixa .x').onclick=fechar; const f=$('#caixa [data-fechar]'); if(f)f.onclick=fechar;}
function fechar(){$('#fundo').hidden=true; if(window._t)clearInterval(window._t);}
async function pix(){const docs=[...sel]; abrir('<h3>Gerando seu PIX...</h3>');
 try{const p=await api('pix',{docs});
  abrir('<h3>Pague com PIX</h3><p class="valor">'+fmt(p.valor)+'</p><img class="qr" src="'+p.qrCode+'" alt="QR Code PIX"><p class="dica">Abra o app do seu banco, escolha PIX e leia o QR Code, ou copie o código abaixo.</p><textarea readonly class="copia" id="copia">'+p.copiaECola+'</textarea><button class="bt pri" id="btCopia">Copiar código PIX</button>'+(p.dinamico?'<p class="estado" id="estado">Aguardando o pagamento...</p>':'<p class="dica">Depois de pagar, envie o comprovante pelo campo "Fale com a gente".</p>'));
  $('#btCopia').onclick=async()=>{try{await navigator.clipboard.writeText(p.copiaECola);}catch{$('#copia').select();document.execCommand('copy');} $('#btCopia').textContent='Código copiado!';};
  if(p.dinamico&&p.txid){window._t=setInterval(async()=>{const r=await fetch('/pagar/'+TK+'/status/'+p.txid);const j=await r.json().catch(()=>({}));
   if(j.status==='PAGA'){clearInterval(window._t);$('#estado').className='estado ok';$('#estado').textContent='Pagamento recebido! Obrigado.';T.forEach(t=>{if(sel.has(t.doc))t.pix='Pago agora';});sel.clear();lista();}},8000);}
 }catch(e){abrir('<h3>Não foi possível gerar o PIX</h3><p>'+e.message+'</p>');}}
async function parcelar(){let n=1; const docs=[...sel];
 const tela=async()=>{abrir('<h3>Calculando...</h3>'); try{const s=await api('simular',{docs,parcelas:n});
  let ops=''; for(let i=1;i<=AC.maxParcelas;i++)ops+='<option value="'+i+'" '+(i===n?'selected':'')+'>'+i+'x</option>';
  abrir('<h3>Parcelar</h3>'+(s.desconto>0?'<p class="desc">Desconto de '+fmt(s.desconto)+' nos juros e multa</p>':'')+'<div class="linha"><span>Valor negociado</span><strong>'+fmt(s.valorAcordo)+'</strong></div>'+
   '<label class="campo">Parcelas depois da entrada <select id="nParc">'+ops+'</select></label>'+
   '<ul class="parc"><li><span>Entrada (hoje)</span><strong>'+fmt(s.entrada)+'</strong></li>'+s.parcelas.map((p,i)=>'<li><span>'+(i+1)+'ª parcela · '+p.vencimento+'</span><strong>'+fmt(p.valor)+'</strong></li>').join('')+'</ul>'+
   '<p class="dica">Ao confirmar, o acordo é registrado e nosso financeiro acompanha os pagamentos. A entrada pode ser paga em seguida pelo PIX.</p><button class="bt pri" id="btConf">Confirmar acordo</button>');
  $('#nParc').onchange=(e)=>{n=Number(e.target.value);tela();};
  $('#btConf').onclick=async()=>{$('#btConf').disabled=true; try{const r=await api('acordo',{docs,parcelas:n}); abrir('<h3>Acordo registrado</h3><p>'+r.mensagem+'</p><button class="bt pri" data-fechar>Fechar</button>');}catch(e){abrir('<h3>Não foi possível registrar</h3><p>'+e.message+'</p>');}};
 }catch(e){abrir('<h3>Não foi possível simular</h3><p>'+e.message+'</p>');}};
 tela();}
document.addEventListener('DOMContentLoaded',()=>{lista();
 if($('#todos'))$('#todos').onchange=(e)=>{sel.clear(); if(e.target.checked)T.filter(t=>!t.pix).forEach(t=>sel.add(t.doc)); lista();};
 if($('#btPix'))$('#btPix').onclick=pix; if($('#btParcelar'))$('#btParcelar').onclick=parcelar;
 $('#btMsg').onclick=async()=>{const tx=$('#txtMsg').value.trim(); if(tx.length<3)return; $('#btMsg').disabled=true;
  try{await api('mensagem',{texto:tx}); $('#txtMsg').value=''; $('#btMsg').textContent='Mensagem enviada';}catch(e){alert(e.message);} finally{setTimeout(()=>{$('#btMsg').disabled=false;$('#btMsg').textContent='Enviar mensagem';},3000);}};
 $('#fundo').onclick=(e)=>{if(e.target.id==='fundo')fechar();};
});`;
  return base(d.empresa, corpo, script);
}

function base(empresa: string, corpo: string, script: string): string {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(empresa || 'Financeiro')} · Pagamento</title>
<style>
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#F3F5F8;color:#1B2433}
.topo{background:#14324F;color:#fff;padding:18px 20px}.emp{font-weight:700;font-size:18px}.sub{opacity:.75;font-size:13px}
main{max-width:640px;margin:0 auto;padding:16px}section{background:#fff;border-radius:14px;padding:16px;margin-bottom:14px;box-shadow:0 1px 2px rgba(20,50,79,.08)}
h1{font-size:20px;margin:0 0 6px}h2{font-size:16px;margin:0}h3{margin:0 0 10px;font-size:18px}p{margin:0 0 8px;color:#435066}
.cab-lista{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}.todos{font-size:14px;color:#435066}
.titulos{list-style:none;margin:0;padding:0}.tit{border-top:1px solid #E6EAF0}.tit:first-child{border-top:0}
.tit label{display:flex;gap:12px;align-items:flex-start;padding:12px 2px;cursor:pointer}.tit input{width:20px;height:20px;margin-top:3px;accent-color:#14324F}
.dados{flex:1;display:flex;flex-direction:column}.doc{font-weight:600}.venc,.enc{font-size:13px;color:#5B6B7F}.pix{font-size:13px;color:#17603F;font-weight:600}
.val{font-weight:700;white-space:nowrap}.tit.pago{opacity:.7}
.acoes{position:sticky;bottom:10px;display:grid;gap:10px;border:1px solid #DCE3EC}.total{display:flex;justify-content:space-between;align-items:baseline}.total strong{font-size:22px}
.bt{appearance:none;border:1px solid #14324F;background:#fff;color:#14324F;border-radius:10px;padding:13px 16px;font:inherit;font-weight:600;width:100%;cursor:pointer}
.bt.pri{background:#14324F;color:#fff}.bt:disabled{opacity:.45;cursor:default}.bt:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid #5B9BD5;outline-offset:2px}
textarea{width:100%;border:1px solid #CBD3DE;border-radius:10px;padding:10px;font:inherit;margin:8px 0}
.fundo{position:fixed;inset:0;background:rgba(15,25,40,.55);display:flex;align-items:flex-end;justify-content:center;padding:0}
.caixa{background:#fff;width:100%;max-width:520px;border-radius:18px 18px 0 0;padding:22px 18px 26px;position:relative;max-height:92vh;overflow:auto}
.fundo[hidden]{display:none}
@media(min-width:640px){.fundo{align-items:center}.caixa{border-radius:18px}}
.x{position:absolute;right:10px;top:8px;border:0;background:none;font-size:28px;color:#5B6B7F;cursor:pointer}
.qr{display:block;width:240px;height:240px;margin:6px auto 10px}.valor{font-size:26px;font-weight:700;color:#14324F;text-align:center;margin:0}
.copia{font-family:ui-monospace,monospace;font-size:12px;height:76px}.dica{font-size:13px}.estado{text-align:center;font-weight:600;color:#8A6208;margin-top:10px}.estado.ok{color:#17603F}
.linha,.parc li{display:flex;justify-content:space-between;padding:6px 0}.parc{list-style:none;margin:8px 0;padding:0;border-top:1px solid #E6EAF0}.parc li{border-bottom:1px solid #EEF1F5}
.campo{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:8px 0}.campo select{font:inherit;padding:6px 10px;border-radius:8px;border:1px solid #CBD3DE}
.desc{color:#17603F;font-weight:600}.vazio{text-align:center;padding:40px 20px}footer{text-align:center;font-size:12px;color:#8A96A6;padding:10px 0 30px}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style></head><body>${corpo}<script>${script}</script></body></html>`;
}
