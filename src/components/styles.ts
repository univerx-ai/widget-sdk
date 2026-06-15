/** Shared CSS reset for Shadow DOM roots */
export const RESET_CSS = `
  *, *::before, *::after {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }
  button {
    font-family: inherit;
    cursor: pointer;
    border: none;
    background: none;
  }
`;

/** Keyframe animations used by widget components */
export const ANIMATIONS_CSS = `
  @keyframes univerx-pulse {
    0% { transform: scale(1); box-shadow: 0 0 0 0 var(--ux-color-alpha); }
    70% { transform: scale(1.05); box-shadow: 0 0 0 10px transparent; }
    100% { transform: scale(1); box-shadow: 0 0 0 0 transparent; }
  }
  @keyframes univerx-slide-up {
    from { opacity: 0; transform: translateY(16px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @keyframes univerx-slide-down {
    from { opacity: 1; transform: translateY(0); }
    to { opacity: 0; transform: translateY(16px); }
  }
`;
