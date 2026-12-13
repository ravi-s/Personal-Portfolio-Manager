import { Route, Routes } from "react-router";

import HomePage from "../pages/HomePage";
import HoldingsPage from "../pages/HoldingsPage";
import ActivityPage from "../pages/ActivityPage";
import DataImportsPage from "../pages/DataImportsPage";
import NotFoundPage from "../pages/NotFoundPage";
import LoginPage from "../features/authentication/LoginPage";
import PortfoliosPage from "../features/portfolios/PortfoliosPage";
import MainLayout from "../layouts/MainLayout";
import RegisterPage from "../features/authentication/RegisterPage";
import { ProtectedRoute } from "../features/authentication/ProtectedRoute";

function App() {
	return (
		<Routes>
			<Route element={<MainLayout />}>
				<Route path="/login" element={<LoginPage />} />
				<Route path="/register" element={<RegisterPage />} />
				<Route element={<ProtectedRoute />}>
					<Route index element={<HomePage />} />
					<Route path="/holdings" element={<HoldingsPage />} />
					<Route path="/transactions" element={<ActivityPage />} />
					<Route path="/imports" element={<DataImportsPage />} />
					<Route path="/portfolios" element={<PortfoliosPage />} />
				</Route>
				<Route path="*" element={<NotFoundPage />} />
			</Route>
		</Routes>
	);
}

export default App;
