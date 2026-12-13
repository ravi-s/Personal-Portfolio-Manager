
import { createElement } from 'react'
import { render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { MemoryRouter } from 'react-router'

import App from '../app/App'
import { AuthContext } from '../features/authentication/AuthContext'
import type { AuthContextType } from '../features/authentication/AuthContext'

const authenticatedContext: AuthContextType = {
    user: {
        id: 1,
        name: 'Test User',
        email: 'test@example.com',
    },
    isLoading: false,
    initializationError: null,
    isAuthenticated: true,
    login: vi.fn(),
    logout: vi.fn(),
}

function renderApp(initialEntry = '/', authContext = authenticatedContext) {
    return render(
        createElement(
            MemoryRouter,
            { initialEntries: [initialEntry] },
            createElement(
                AuthContext.Provider,
                { value: authContext },
                createElement(App),
            ),
        ),
    )
}

describe('Application shell', () => {
    it('displays the application header and primary navigation', () => {
        renderApp()

        expect(
            screen.getByRole('heading', { name: 'Investment Platform' }),
        ).toBeInTheDocument()

        expect(
            screen.getByRole('link', { name: 'Executive Cockpit' }),
        ).toHaveAttribute('href', '/')

        expect(
            screen.getByRole('link', { name: 'Holdings & Analytics' }),
        ).toHaveAttribute('href', '/holdings')

        expect(
            screen.getByRole('link', { name: 'Activity' }),
        ).toHaveAttribute('href', '/transactions')

        expect(
            screen.getByRole('link', { name: 'Data Imports' }),
        ).toHaveAttribute('href', '/imports')

        const navigation = within(screen.getByRole('navigation', { name: 'Primary navigation' }))
        expect(navigation.getByRole('link', { name: 'My Portfolios' })).toHaveAttribute('href', '/portfolios')
        expect(navigation.queryByRole('link', { name: 'Login' })).not.toBeInTheDocument()
    })

    it('shows only login navigation when unauthenticated', () => {
        renderApp('/login', {
            ...authenticatedContext,
            user: null,
            isAuthenticated: false,
        })

        const navigation = within(screen.getByRole('navigation', { name: 'Primary navigation' }))
        expect(navigation.getByRole('link', { name: 'Login' })).toHaveAttribute('href', '/login')
        expect(navigation.getAllByRole('link')).toHaveLength(1)
    })

    it('does not show navigation links while authentication is loading', () => {
        renderApp('/login', {
            ...authenticatedContext,
            user: null,
            isAuthenticated: false,
            isLoading: true,
        })

        const navigation = within(screen.getByRole('navigation', { name: 'Primary navigation' }))
        expect(navigation.queryAllByRole('link')).toHaveLength(0)
    })

    it('routes the root path to the Executive Cockpit', () => {
        renderApp('/')

        expect(
            screen.getByRole('heading', { name: 'Executive Cockpit' }),
        ).toBeInTheDocument()
    })

    it('routes /holdings to Holdings & Analytics', () => {
        renderApp('/holdings')

        expect(
            screen.getByRole('heading', { name: 'Holdings & Analytics' }),
        ).toBeInTheDocument()
    })

    it('routes /transactions to Activity', () => {
        renderApp('/transactions')

        expect(
            screen.getByRole('heading', { name: 'Activity' }),
        ).toBeInTheDocument()
    })

    it('routes /imports to Data Imports', () => {
        renderApp('/imports')

        expect(
            screen.getByRole('heading', { name: 'Data Imports' }),
        ).toBeInTheDocument()
    })

    it('preserves the existing portfolios route', () => {
        renderApp('/portfolios')

        expect(
            screen.getByRole('heading', { name: 'My Portfolios' }),
        ).toBeInTheDocument()
    })

    it('uses a single main landmark for page content', () => {
        renderApp('/portfolios')

        expect(screen.getAllByRole('main')).toHaveLength(1)
    })
})
