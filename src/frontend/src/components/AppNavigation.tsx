import { NavLink } from "react-router";

import { useAuth } from "../features/authentication/useAuth";

function AppNavigation() {
	const { isAuthenticated, isLoading } = useAuth();
	const linkClasses = ({ isActive }: { isActive: boolean }) =>
		`rounded-md px-3 py-2 text-sm font-medium transition-colors ${
			isActive
				? "bg-slate-100 text-slate-900"
				: "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
		}`;

	return (
		<nav
			aria-label="Primary navigation"
			className="border-b border-slate-200 bg-white"
		>
			<div className="mx-auto flex max-w-7xl flex-wrap gap-2 px-4 py-3 sm:px-6">
				{!isLoading && (
					isAuthenticated ? (
						<>
							<NavLink to="/" end className={linkClasses}>
								Executive Cockpit
							</NavLink>

							<NavLink to="/holdings" className={linkClasses}>
								Holdings &amp; Analytics
							</NavLink>

							<NavLink to="/transactions" className={linkClasses}>
								Activity
							</NavLink>

							<NavLink to="/imports" className={linkClasses}>
								Data Imports
							</NavLink>

							<NavLink to="/portfolios" className={linkClasses}>
								My Portfolios
							</NavLink>
						</>
					) : (
						<NavLink to="/login" end className={linkClasses}>
							Login
						</NavLink>
					)
				)}
			</div>
		</nav>
	);
}

export default AppNavigation;
