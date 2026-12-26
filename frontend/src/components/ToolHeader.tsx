import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { toneOf, type ToolDef } from '../tools';

/** Page header shared by every tool: breadcrumb, icon, title and a one-line description. */
export default function ToolHeader({ tool, description, children }: { tool: ToolDef; description?: ReactNode; children?: ReactNode }) {
  const section = tool.category.toLowerCase().replace(/[^a-z]+/g, '-');
  return (
    <header className="tool-head" style={{ '--tone': toneOf(tool) } as CSSProperties}>
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/">All tools</Link><ChevronRight size={14} aria-hidden /><Link to={`/#${section}`}>{tool.category}</Link>
      </nav>
      <div className="tool-head__title">
        <span className="tool-ico tool-ico--lg"><tool.icon size={24} aria-hidden /></span>
        <div>
          <h1>{tool.title}</h1>
          <p className="muted">{description ?? tool.description}</p>
        </div>
      </div>
      {children}
    </header>
  );
}
