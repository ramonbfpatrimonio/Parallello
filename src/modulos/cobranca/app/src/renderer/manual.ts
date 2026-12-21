// Botão Imprimir do manual; manual.html?imprimir abre direto a janela de impressão.
document.getElementById('btn-imprimir')?.addEventListener('click', () => window.print());
if (/[?&]imprimir/.test(location.search)) window.addEventListener('load', () => setTimeout(() => window.print(), 400));
