import { getEthPrice } from "@/lib/pricefeeds";

export async function loader() {
  try {
    const price = await getEthPrice();
    return Response.json({ price });
  } catch (error) {
    console.error("Error fetching ETH price:", error);
    return Response.json(
      { error: "Failed to fetch ETH price" },
      { status: 500 },
    );
  }
}
