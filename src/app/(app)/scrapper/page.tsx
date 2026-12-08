import { redirect } from "next/navigation";

// Scrapper no tiene página propia: arranca en la primera subsección.
export default function ScrapperPage() {
  redirect("/scrapper/genera-informe");
}
