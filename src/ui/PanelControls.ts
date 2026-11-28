export function addPanelMinimizeControl(
  panel: HTMLElement,
  header: HTMLElement,
  panelName: string,
  iconLabel: string
): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'panel-minimize-btn';

  const updateButton = () => {
    const minimized = panel.classList.contains('panel-minimized');
    const action = minimized ? 'Restore' : 'Minimize';
    button.textContent = minimized ? iconLabel : '-';
    button.setAttribute('aria-label', `${action} ${panelName} panel`);
    button.setAttribute('aria-expanded', String(!minimized));
    button.title = `${action} ${panelName}`;
  };

  button.addEventListener('click', () => {
    panel.classList.toggle('panel-minimized');
    updateButton();
  });

  header.appendChild(button);
  updateButton();
}
