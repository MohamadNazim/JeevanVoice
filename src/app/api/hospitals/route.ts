import { NextRequest, NextResponse } from "next/server";
import { TN_VERIFIED_HOSPITALS } from "@/lib/hospitals";
import {
  applyAvailabilityOverride,
  resetHospitalAvailability,
  setHospitalAvailability,
} from "@/lib/hospitalAvailability";
import { ErStatus } from "@/types/incident";

export async function GET() {
  const hospitals = TN_VERIFIED_HOSPITALS.map(applyAvailabilityOverride);
  return NextResponse.json({ hospitals });
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      hospital_id?: string;
      er_status?: ErStatus;
      icu_beds_available?: number;
    };
    if (!body.hospital_id || !body.er_status) {
      return NextResponse.json(
        { error: "hospital_id and er_status are required." },
        { status: 400 }
      );
    }
    const override = setHospitalAvailability(
      body.hospital_id,
      body.er_status,
      body.icu_beds_available
    );
    return NextResponse.json({
      hospital_id: body.hospital_id,
      ...override,
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to update hospital availability." },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  resetHospitalAvailability();
  return NextResponse.json({ ok: true });
}
