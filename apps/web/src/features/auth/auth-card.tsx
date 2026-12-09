import type { ReactNode } from "react";

export function AuthCard({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6 rounded-lg border-2 border-border bg-background p-6 shadow-sm sm:p-8">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-3xl font-bold">{title}</h1>
        {description ? <p className="text-lg text-muted-foreground">{description}</p> : null}
      </div>
      {children}
      {footer ? (
        <div className="flex flex-col gap-2 border-t border-border pt-4">{footer}</div>
      ) : null}
    </div>
  );
}
