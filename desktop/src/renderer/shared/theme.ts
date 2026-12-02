/** Puts the `dark` class on the page while the system is in dark mode, and keeps it in step. Call once at start. */
export function followSystemTheme(): void {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    const root = document.documentElement;
    root.classList.toggle("dark", query.matches);
    root.style.colorScheme = query.matches ? "dark" : "light";
  };
  apply();
  query.addEventListener("change", apply);
}
