document.addEventListener('DOMContentLoaded', () => {
  if (!document.body.classList.contains('pp-gallery')) return;
  const panel = document.querySelector('.panel');
  const button = document.createElement('button');
  button.type = 'button'; button.className = 'pp-panel-toggle';
  button.textContent = 'Mostrar controles'; button.setAttribute('aria-expanded','false');
  button.onclick = () => {
    const expanded = panel.classList.toggle('expanded');
    button.textContent = expanded ? 'Recolher controles' : 'Mostrar controles';
    button.setAttribute('aria-expanded',String(expanded));
  };
  panel.querySelector('.panel-header').after(button);
});
