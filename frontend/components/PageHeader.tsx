import { ErpTitle } from "@/components/common/ErpPage";
import Link from 'next/link';
import { ReactNode } from 'react';

interface Tab { label: string; href: string; }
interface Props {
  module: { name: string; path: string };
  title: string;
  titleAccent?: string;
  description?: string;
  actions?: ReactNode;
  tabs?: Tab[];
  activeTab?: string;
}

export function PageHeader({ module, title, titleAccent, description, actions, tabs, activeTab }: Props) {
  return (
    <ErpTitle
      title={title}
      accent={titleAccent}
      sub={description}
      actions={
        <>
          <nav aria-label="Breadcrumb" className="erp-crumbs">
            <Link href="/home">Home</Link> / <Link href={module.path}>{module.name}</Link>
          </nav>
          {actions}
        </>
      }
      tabs={tabs && tabs.length > 0 ? (
        <nav className="erp-tabs" aria-label={module.name}>
          {tabs.map((t) => (
            <Link key={t.href} href={t.href} className="erp-tab" aria-current={activeTab === t.label ? 'page' : undefined}>{t.label}</Link>
          ))}
        </nav>
      ) : undefined}
    />
  );
}
