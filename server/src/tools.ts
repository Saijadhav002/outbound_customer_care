import { customers } from "./data/customers.js";
import { findApprovedFaq, type EmbeddingProvider } from "./data/faq.js";

type ToolRequest = { name: string; arguments: Record<string, unknown> };
type ToolServices = { embedText: EmbeddingProvider };

const callOutcomes: Array<{ customerId: string; outcome: string; notes: string; at: string }> = [];
const humanFollowups: Array<{ customerId: string; reason: string; language: string; at: string }> = [];
const deliveryAddressConfirmations: Array<{ customerId: string; address: string; at: string }> = [];

function requiredString(args: Record<string, unknown>, key: string, max = 500): string {
  const value = args[key];
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    throw new Error(`Invalid ${key}`);
  }
  return value.trim();
}

function getCustomer(customerId: string) {
  const customer = customers.find((item) => item.id === customerId);
  if (!customer) throw new Error("Customer not found in POC data");
  return customer;
}

export async function executeTool(request: ToolRequest, services: ToolServices) {
  const args = request.arguments ?? {};
  const name = request.name.includes(":")
    ? request.name.slice(request.name.lastIndexOf(":") + 1)
    : request.name;

  switch (name) {
    case "get_customer_details": {
      const customer = getCustomer(requiredString(args, "customer_id", 30));
      return {
        ok: true,
        customer: {
          id: customer.id,
          name: customer.name,
          address: customer.confirmedAddress ?? customer.address
        }
      };
    }

    case "confirm_delivery_address": {
      const customer = getCustomer(requiredString(args, "customer_id", 30));
      const address = requiredString(args, "address", 350);
      if (args.customer_confirmed !== true) {
        return { ok: false, confirmed: false, message: "Explicit customer confirmation is required." };
      }
      const currentAddress = customer.confirmedAddress ?? customer.address;
      const normalizedAddress = (value: string) => value.toLocaleLowerCase().replace(/\s+/g, " ").trim();
      if (normalizedAddress(address) !== normalizedAddress(currentAddress)) {
        return { ok: false, confirmed: false, message: "The address does not match the saved delivery address." };
      }
      const confirmation = { customerId: customer.id, address: currentAddress, at: new Date().toISOString() };
      deliveryAddressConfirmations.push(confirmation);
      return { ok: true, confirmed: true, ...confirmation };
    }

    case "update_delivery_address": {
      const customer = getCustomer(requiredString(args, "customer_id", 30));
      const address = requiredString(args, "address", 350);
      if (args.customer_confirmed !== true) {
        return { ok: false, saved: false, message: "Explicit approval of the corrected address is required before updating." };
      }
      const currentAddress = customer.confirmedAddress ?? customer.address;
      if (address.toLocaleLowerCase() === currentAddress.toLocaleLowerCase()) {
        return { ok: false, saved: false, message: "The address is unchanged; no update is needed." };
      }
      customer.confirmedAddress = address;
      return { ok: true, saved: true, customer_id: customer.id, delivery_address: address };
    }

    case "get_product_faq": {
      const question = requiredString(args, "question", 500);
      const result = await findApprovedFaq(question, services.embedText);
      return result
        ? { ok: true, approved: true, retrieved: result }
        : { ok: true, approved: false, retrieved: null, message: "No approved answer exists. Offer human follow-up." };
    }

    case "record_call_outcome": {
      const customerId = requiredString(args, "customer_id", 30);
      getCustomer(customerId);
      const allowed = ["delivery_ready", "callback_requested", "refused", "wrong_number", "unresolved"];
      const outcome = requiredString(args, "outcome", 40);
      if (!allowed.includes(outcome)) throw new Error("Unsupported call outcome");
      const notes = typeof args.notes === "string" ? args.notes.slice(0, 500) : "";
      const record = { customerId, outcome, notes, at: new Date().toISOString() };
      callOutcomes.push(record);
      return { ok: true, recorded: true, ...record };
    }

    case "request_human_followup": {
      const customerId = requiredString(args, "customer_id", 30);
      getCustomer(customerId);
      const reason = requiredString(args, "reason", 300);
      const language = typeof args.language === "string" ? args.language.slice(0, 30) : "unknown";
      const record = { customerId, reason, language, at: new Date().toISOString() };
      humanFollowups.push(record);
      return { ok: true, followup_created: true, message: "A human follow-up has been added to the POC queue." };
    }

    default:
      throw new Error("Tool is not allow-listed");
  }
}

export function getPocState() {
  return { callOutcomes, humanFollowups, deliveryAddressConfirmations };
}
