/** Send an email through the mail service's HTTP API. */
export async function sendEmail(to, subject) {
  const res = await fetch(`${process.env.MAIL_URL}/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to, subject }),
  });
  if (!res.ok) throw new Error(`mail: ${res.status}`);
}
