export function addPanelMinimizeControl(
  panel: HTMLElement,
  header: HTMLElement,
  panelName: string,
  iconPath: string
): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'panel-minimize-btn';

  const icon = document.createElement('img');
  icon.src = iconPath;
  icon.alt = '';
  icon.setAttribute('aria-hidden', 'true');

  const updateButton = () => {
    const minimized = panel.classList.contains('panel-minimized');
    const action = minimized ? 'Restore' : 'Minimize';
    if (minimized) {
      button.replaceChildren(icon);
    } else {
      button.textContent = '-';
    }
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
