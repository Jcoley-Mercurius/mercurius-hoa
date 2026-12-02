/** The frame of a Workspace page before an Association is chosen: sign-in, enrolment, the picker. */
export function PageFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <header className="border-b border-border">
        <p className="mx-auto max-w-2xl px-6 py-4 text-lg font-semibold">Mercurius HOA Workspace</p>
      </header>
      <main className="mx-auto max-w-2xl px-6 py-10">
        <h1 className="mb-6 text-3xl font-semibold">{title}</h1>
        {children}
      </main>
    </>
  );
}
