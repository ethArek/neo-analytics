import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '../theme';
import { Navbar } from './Navbar';

describe('Navbar', () => {
  it('highlights the active nav item', () => {
    render(
      <ThemeProvider>
        <Navbar nav={{ neoX: true }} brandMark="NX" brandHref="/neo-x" />
      </ThemeProvider>,
    );

    const neoXLink = screen.getByRole('link', { name: 'Neo X' });
    const neoFSLink = screen.getByRole('link', { name: 'NeoFS new' });
    const neoN3Link = screen.getByText('Neo N3');

    expect(neoXLink).toHaveClass('nav-link', 'is-active');
    expect(neoN3Link).toHaveClass('nav-link');
    expect(neoN3Link).not.toHaveClass('is-active');
    expect(neoXLink).not.toHaveTextContent('new');
    expect(neoFSLink).toHaveTextContent('new');
    expect(neoXLink).toHaveAttribute('href', '/neo-x');
    expect(neoFSLink).toHaveAttribute('href', '/neo-fs');
    expect(screen.getByRole('link', { name: /Neo Analytics/i })).toHaveAttribute('href', '/neo-x');
    expect(screen.getByRole('button', { name: /switch to light mode/i })).toBeInTheDocument();
  });
});
