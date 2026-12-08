/** Line icons for navigation, 20 px, drawn with currentColor so they follow the text colour. */
const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg className="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

export const DashboardIcon = () => <Svg><rect x="3.5" y="3.5" width="7" height="8" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="5" rx="1.5" /><rect x="13.5" y="11.5" width="7" height="9" rx="1.5" /><rect x="3.5" y="14.5" width="7" height="6" rx="1.5" /></Svg>;
export const AgentsIcon = () => <Svg><rect x="4" y="7.5" width="16" height="12" rx="3" /><path d="M12 7.5V4.5" /><circle cx="12" cy="3.5" r="1" /><circle cx="9" cy="13" r="1.2" /><circle cx="15" cy="13" r="1.2" /><path d="M9.5 16.5h5" /><path d="M2 12.5v3M22 12.5v3" /></Svg>;
export const SavingsIcon = () => <Svg><path d="M4 17.5 9.5 12l3.5 3.5L20 8.5" /><path d="M15 8.5h5v5" /><path d="M4 21h16" /></Svg>;
export const ReportsIcon = () => <Svg><path d="M6.5 3.5h8l4 4v13h-12z" /><path d="M14.5 3.5v4h4" /><path d="M9.5 17v-3M12.5 17v-5M15.5 17v-2" /></Svg>;
export const SettingsIcon = () => <Svg><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M21.2 12h-2.4M5.2 12H2.8M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7M18.5 18.5l-1.7-1.7M7.2 7.2 5.5 5.5" /></Svg>;
export const BellIcon = () => <Svg><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></Svg>;
export const ChevronIcon = () => <Svg><path d="m7 10 5 5 5-5" /></Svg>;
