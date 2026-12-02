import { signOutAction } from "./actions";

export function SignOutButton() {
  return (
    <form action={signOutAction}>
      <button type="submit" className="underline underline-offset-4">
        Sign out
      </button>
    </form>
  );
}
