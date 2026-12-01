import { notFound } from "next/navigation";

/** Every request to an address that names no surface ends here. */
export default function NoSite() {
  notFound();
}
