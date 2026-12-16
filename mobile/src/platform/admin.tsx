import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { parseCustomers, contactsCsv } from "./contacts";
import React, { useState } from "react";
import { Text, View, Share, Alert, Platform, Pressable, StyleSheet } from "react-native";
import { Button, Card, Field, Title, Line, Chip, Icon, ClientAvatar, c, fonts, s } from "./ui";
import { usePlatform, RecordData } from "./client";
import { Picker, useSubmit, dollars, dateNow } from "./flows";
export function Team({ onProfile, onOpenInvite, location = "all" }: {
  onProfile: (id: string) => void; onOpenInvite: () => void; location?: string;
}) {
  const { snapshot } = usePlatform();
  const { state, locations } = snapshot!;
  const { send, error, busy, setError } = useSubmit();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("barber");
  const [shopId, setShopId] = useState(location === "all" ? "scottsdale" : location);
  const [rosterId, setRosterId] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteExisting, setInviteExisting] = useState(false);
  const [created, setCreated] = useState<RecordData | null>(null);
  const [expanded, setExpanded] = useState("");
  const [deactivating, setDeactivating] = useState(false);
  const [copied, setCopied] = useState(false);
  const staff = (state.users as RecordData[]).filter((user) => user.active &&
    ["barber", "owner"].includes(user.role));
  const team = staff.filter((user) => location === "all" || user.locations.includes(location))
    .sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner") ||
      a.name.localeCompare(b.name));
  const roster = staff.filter((user) => user.rosterOnly);
  const rosterBarber = roster.find((user) => user.id === rosterId);
  const pending = new Set((state.invitations as RecordData[]).filter((invite) =>
    !invite.used && invite.expiresAt > Date.now()).map((invite) => invite.barberId));
  const locationName = (id: string) => locations.find((shop) => shop.id === id)?.name || id;
  const locationChoices = [...locations, { id: "both", name: "Both shops" }];
  const needsAccess = team.filter((user) => user.rosterOnly).length;

  function openInvite(existingId = "") {
    setRosterId(existingId);
    setInviteExisting(!!existingId);
    setName("");
    setEmail("");
    setRole("barber");
    setShopId(location === "all" ? "scottsdale" : location);
    setCreated(null);
    setCopied(false);
    setError("");
    setInviteOpen(true);
    onOpenInvite();
  }

  function createInvitation() {
    void send("invite.create", {
      name, email: email.trim(), role: rosterId ? "barber" : role, barberId: rosterId || undefined,
      locations: shopId === "both" ? locations.map((shop) => shop.id) : [shopId],
    }, setCreated);
  }

  async function shareInvitation() {
    if (!created) return;
    const message = `You’re invited to Hairflix. Open https://www.hairflixbarbershop.com/portal/ and choose Create account. Use ${created.email} and enter this one-time code: ${created.code}`;
    try {
      if (Platform.OS === "web") {
        await navigator.clipboard.writeText(message);
        setCopied(true);
      } else await Share.share({ message });
    } catch {
      setError("Copy the invitation code above to share it.");
    }
  }

  return (
    <>
      <View style={teamStyles.teamHeader}>
        <View style={teamStyles.fill}>
          <Text accessibilityRole="header" style={s.h1}>Your team</Text>
          <Text style={s.muted}>{location === "all" ? "All shops" : locationName(location)} · {team.length} {team.length === 1 ? "person" : "people"}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={inviteOpen ? "Close invitation" : "Add staff"}
          accessibilityState={{ expanded: inviteOpen }} onPress={() => {
            if (inviteOpen) { setInviteOpen(false); setError(""); }
            else openInvite();
          }} style={[teamStyles.add, inviteOpen && teamStyles.close]}>
          <Icon name={inviteOpen ? "close" : "add"} size={18} />
          <Text style={s.buttonText}>{inviteOpen ? "Close" : "Add staff"}</Text>
        </Pressable>
      </View>

      {inviteOpen && (
        <Card style={teamStyles.panel}>
          {created ? (
            <>
              <Text accessibilityRole="header" style={s.h2}>Invitation ready</Text>
              <Text style={s.muted}>{created.email} · {created.role === "owner" ? "Shop owner" : "Barber"}</Text>
              <Text selectable style={teamStyles.code}>{created.code}</Text>
              <Text style={s.muted}>Share privately. The code expires in seven days.</Text>
              <Button label={copied ? "Invitation copied" : Platform.OS === "web" ? "Copy invitation" : "Share invitation"}
                icon="copy-outline" onPress={() => void shareInvitation()} />
              <Button label="Invite someone else" secondary onPress={() => openInvite()} />
            </>
          ) : (
            <>
              <Text accessibilityRole="header" style={s.h2}>Invite staff</Text>
              {!!roster.length && <View style={s.chips}>
                <Chip label="New staff" selected={!inviteExisting} onPress={() => {
                  setInviteExisting(false);
                  setRosterId("");
                }} />
                <Chip label="Existing barber" selected={inviteExisting} onPress={() => setInviteExisting(true)} />
              </View>}
              {inviteExisting && <Picker label="Barber profile" items={roster}
                value={rosterId} onChange={(id) => { setRosterId(id); setError(""); }} />}
              {rosterBarber && <Text style={[s.muted, teamStyles.inviteHint]}>
                {rosterBarber.name} · {rosterBarber.locations.map(locationName).join(" / ")}
              </Text>}
              {!inviteExisting && <Field label="Name" value={name} onChangeText={setName} />}
              <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
              {!inviteExisting && <>
                <Picker label="Role" items={[{ id: "barber", name: "Barber" }, { id: "owner", name: "Shop owner · full access" }]}
                  value={role} onChange={setRole} />
                <Picker label="Assigned shop" items={locationChoices} value={shopId} onChange={setShopId} />
              </>}
              <Button label="Create invitation" disabled={busy || !email.trim() || (inviteExisting ? !rosterId : !name.trim())}
                onPress={createInvitation} />
            </>
          )}
          {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        </Card>
      )}

      <View style={[s.row, s.between, teamStyles.rosterHeader]}>
        <Text accessibilityRole="header" style={teamStyles.heading}>Roster</Text>
        {!!needsAccess && <Text style={s.muted}>{needsAccess} need sign-in</Text>}
      </View>
      <Card style={teamStyles.panel}>
        {team.map((user, index) => {
          const open = expanded === user.id;
          const status = user.rosterOnly ? pending.has(user.id) ? "Invited" : "Needs sign-in" : "Has access";
          return (
            <View key={user.id} style={index > 0 && teamStyles.divider}>
              <Pressable accessibilityRole="button" accessibilityLabel={user.name + ", " + status}
                accessibilityState={{ expanded: open }} onPress={() => {
                  setExpanded(open ? "" : user.id);
                  setDeactivating(false);
                  setError("");
                }} style={({ pressed }) => [teamStyles.member, pressed && { opacity: .7 }]}>
                <ClientAvatar name={user.name} size={40} decorative />
                <View style={teamStyles.fill}>
                  <Text style={teamStyles.memberName}>{user.name}</Text>
                  <Text style={s.muted}>{user.role === "owner" ? "Shop owner" : "Barber"} · {user.locations.map(locationName).join(" / ")}</Text>
                </View>
                <Text style={[teamStyles.access, user.rosterOnly && teamStyles.pending]}>{status}</Text>
                <Icon name={open ? "chevron-up" : "chevron-forward"} color={c.muted} size={16} />
              </Pressable>
              {open && (
                <View style={teamStyles.details}>
                  {!!user.email && <Line label="Email" value={user.email} />}
                  {user.role === "barber" && <>
                    {user.rosterOnly && <Button label="Invite to sign in" icon="mail-outline" onPress={() => openInvite(user.id)} />}
                    <Button label="Edit profile & employment" secondary onPress={() => onProfile(user.id)} />
                    <View style={teamStyles.assignment}>
                      <Picker label="Assigned shop" items={locationChoices}
                        value={user.locations.length === 2 ? "both" : user.locations[0]}
                        onChange={(id) => {
                          if (!busy) void send("user.update", { id: user.id, locations: id === "both" ? locations.map((shop) => shop.id) : [id] });
                        }} />
                    </View>
                    <Line label="Working hours" value={user.availabilityLocked ? "Set by owner" : "Barber can edit"} />
                    <Button label={user.availabilityLocked ? "Let barber edit hours" : "Lock hours to owner"}
                      secondary disabled={busy}
                      onPress={() => void send("user.update", { id: user.id, availabilityLocked: !user.availabilityLocked })} />
                    {deactivating ? <>
                      <Text style={[s.muted, teamStyles.inviteHint]}>Resolve future appointments before removing this barber’s access.</Text>
                      <Button label="Confirm deactivation" disabled={busy} onPress={() =>
                        void send("user.update", { id: user.id, active: false }, () => setExpanded(""))} />
                      <Button label="Keep barber" secondary disabled={busy} onPress={() => setDeactivating(false)} />
                    </> : <Button label="Deactivate barber" secondary disabled={busy} onPress={() => setDeactivating(true)} />}
                  </>}
                  {!inviteOpen && !!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
                </View>
              )}
            </View>
          );
        })}
        {!team.length && <Text style={s.muted}>No staff assigned to this shop.</Text>}
      </Card>
    </>
  );
}

const teamStyles = StyleSheet.create({
  teamHeader: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 21 },
  rosterHeader: { marginBottom: 8 },
  fill: { flex: 1, minWidth: 0 },
  add: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 13, minHeight: 46, borderRadius: 12, backgroundColor: "#c52836" },
  close: { backgroundColor: c.raised },
  panel: { padding: 15, borderRadius: 22 },
  heading: { color: c.text, fontFamily: fonts.semibold, fontSize: 18 },
  divider: { borderTopColor: c.line, borderTopWidth: 1 },
  member: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 59, paddingVertical: 9 },
  memberName: { color: c.text, fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20 },
  access: { fontFamily: fonts.semibold, color: c.muted, fontSize: 11, lineHeight: 16 },
  pending: { color: "#f1a1b0" },
  details: { paddingBottom: 14 },
  assignment: { marginTop: 13 },
  inviteHint: { marginTop: 8, marginBottom: 11 },
  code: { color: c.text, fontFamily: fonts.semibold, fontSize: 17, paddingVertical: 12, letterSpacing: .5 },
});
export function Customers() {
  const { snapshot, request, act } = usePlatform(),
    { state, user } = snapshot!,
    { send, error, busy } = useSubmit(),
    [name, N] = useState(""),
    [email, E] = useState(""),
    [phone, P] = useState(""),
    [csv, C] = useState(""),
    [preview, V] = useState<RecordData[] | null>(null),
    [report, R] = useState<RecordData | null>(null),
    [keep, K] = useState(""),
    [remove, M] = useState(""),
    [localError, X] = useState(""),
    [transferring, Q] = useState(false),
    [search, Search] = useState(""),
    [showMerge, ShowMerge] = useState(false);
  const previewText = (text: string) => {
    const rows = parseCustomers(text);
    if (!rows.length || rows.length > 5000)
      throw Error("Import 1–5,000 contacts per file.");
    if (
      encodeURIComponent(JSON.stringify(rows)).replace(/%[A-F\d]{2}/gi, "x")
        .length > 750000
    )
      throw Error("This file has too much data. Split it into smaller CSVs.");
    V(rows);
    R(null);
  };
  async function pickFile() {
    try {
      X("");
      Q(true);
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          "text/csv",
          "text/comma-separated-values",
          "application/vnd.ms-excel",
          "application/json",
          "text/plain",
        ],
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if ((asset.size || 0) > 750000) throw Error("Choose a CSV under 750 KB.");
      const text =
        Platform.OS === "web"
          ? await (asset.file as globalThis.File).text()
          : await new File(asset.uri).text();
      C("");
      previewText(text);
    } catch (e) {
      X((e as Error).message);
    } finally {
      Q(false);
    }
  }
  async function exportFile() {
    try {
      X("");
      Q(true);
      const data = await request("export"),
        csv = contactsCsv(data.customers),
        filename = "hairflix-contacts-" + dateNow() + ".csv";
      if (Platform.OS === "web") {
        const url = URL.createObjectURL(
          new Blob([csv], { type: "text/csv;charset=utf-8" }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        if (!(await Sharing.isAvailableAsync()))
          throw Error("File sharing is unavailable on this device.");
        const file = new File(Paths.cache, filename);
        file.write(csv);
        await Sharing.shareAsync(file.uri, {
          mimeType: "text/csv",
          UTI: "public.comma-separated-values-text",
        });
      }
    } catch (e) {
      X((e as Error).message);
    } finally {
      Q(false);
    }
  }
  async function confirmImport() {
    if (!preview) return;
    try {
      Q(true);
      X("");
      const result = await act("customers.import", { rows: preview });
      R(result);
      V(null);
      C("");
    } catch (e) {
      X((e as Error).message);
    } finally {
      Q(false);
    }
  }

  return (
    <>
      <Title title="Customers" />
      {user.role === "owner" && (
        <>
          <Title
            title="Import & export"
            sub="Imports do not opt anyone into marketing. Account-linked identities are never merged automatically."
          />
          <Button
            label={transferring ? "Working…" : "Import contacts from CSV file"}
            icon="cloud-upload-outline"
            disabled={busy || transferring}
            onPress={() => void pickFile()}
          />
          <Button
            label="Export contacts as CSV"
            icon="download-outline"
            secondary
            disabled={busy || transferring}
            onPress={() => void exportFile()}
          />
          <Text style={s.muted}>
            Supports Squire customer reports and standard Name, Email, Phone
            CSVs. Preview before importing. Duplicate email addresses or phone
            numbers are skipped.
          </Text>
          <Field
            label="Or paste CSV / JSON"
            multiline
            value={csv}
            onChangeText={(v) => {
              C(v);
              V(null);
            }}
          />
          <Button
            label="Preview import"
            secondary
            onPress={() => {
              try {
                X("");
                previewText(csv);
              } catch (e) {
                X((e as Error).message);
              }
            }}
          />
          {preview && (
            <Card>
              <Text style={s.text}>
                {preview.length} rows ready for validation
              </Text>
              {preview.slice(0, 5).map((r, i) => (
                <Text style={s.muted} key={i}>
                  {r.name} · {r.email}
                </Text>
              ))}
              <Button
                label="Confirm import"
                disabled={busy || transferring}
                onPress={() => void confirmImport()}
              />
            </Card>
          )}
          {report && (
            <Card>
              <Text style={s.text}>
                {report.created} added · {report.duplicates} duplicates ·{" "}
                {report.rejected.length} rejected
              </Text>
              {report.rejected.map((r: RecordData) => (
                <Text key={r.row} style={s.error}>
                  Row {r.row}: {r.error}
                </Text>
              ))}
            </Card>
          )}
          <Button
            label={
              showMerge ? "Hide duplicate merge" : "Merge duplicate contacts"
            }
            secondary
            onPress={() => ShowMerge(!showMerge)}
          />
          {showMerge && (
            <>
              <Field
                label="Find contacts to merge"
                value={search}
                onChangeText={Search}
              />
              <Text style={s.muted}>
                Showing up to 20 matches. Search by name, email or phone.
              </Text>{" "}
              <Title title="Merge duplicate imports" />
              <Picker
                label="Keep customer"
                items={state.customers
                  .filter(
                    (x: RecordData) =>
                      !x.userId &&
                      [x.name, x.email, x.phone]
                        .join(" ")
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                  )
                  .slice(0, 20)}
                value={keep}
                onChange={K}
              />
              <Picker
                label="Remove duplicate"
                items={state.customers
                  .filter(
                    (x: RecordData) =>
                      !x.userId &&
                      x.id !== keep &&
                      [x.name, x.email, x.phone]
                        .join(" ")
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                  )
                  .slice(0, 20)}
                value={remove}
                onChange={M}
              />
              <Button
                label="Merge selected duplicates"
                secondary
                disabled={busy || !keep || !remove}
                onPress={() =>
                  Alert.alert(
                    "Merge records?",
                    "Visits, messages and ledger references move to the kept record. This cannot be automatically undone.",
                    [
                      { text: "Back" },
                      {
                        text: "Merge",
                        onPress: () =>
                          void send("customer.merge", {
                            keepId: keep,
                            removeId: remove,
                          }),
                      },
                    ],
                  )
                }
              />
            </>
          )}
        </>
      )}
      <Field label="Search contacts" value={search} onChangeText={Search} />
      <Text style={s.muted}>
        {state.customers.length} saved contacts · showing up to 50 matches
      </Text>
      {state.customers
        .filter((x: RecordData) =>
          [x.name, x.email, x.phone]
            .join(" ")
            .toLowerCase()
            .includes(search.toLowerCase()),
        )
        .slice(0, 50)
        .map((x: RecordData) => (
          <Card key={x.id}>
            <Text style={s.h2}>{x.name}</Text>
            <Text style={s.muted}>
              {x.email || ""} {x.phone || ""}
            </Text>
          </Card>
        ))}
      <Title title="Add customer" />
      <Field label="Name" value={name} onChangeText={N} />
      <Field label="Email" value={email} onChangeText={E} />
      <Field label="Phone" value={phone} onChangeText={P} />
      <Button
        label="Save customer"
        disabled={busy}
        onPress={() =>
          void send("customer.save", { name, email, phone }, () => {
            N("");
            E("");
            P("");
          })
        }
      />
      {!!(error || localError) && (
        <Text style={s.error}>{error || localError}</Text>
      )}
    </>
  );
}
export function Reports({ initialLocation = "all" }: { initialLocation?: string }) {
  const { snapshot } = usePlatform(),
    { state, user, locations } = snapshot!,
    [loc, L] = useState(initialLocation),
    [from, F] = useState(dateNow().slice(0, 7) + "-01"),
    [through, T] = useState(dateNow()),
    { send, error, busy } = useSubmit(),
    [bid, B] = useState(""),
    [due, D] = useState(dateNow());
  const visits = state.visits.filter(
      (v: RecordData) =>
        (loc === "all" || v.locationId === loc) &&
        v.date >= from &&
        v.date <= through,
    ),
    ledger = state.ledger.filter(
      (x: RecordData) =>
        x.kind === "service" &&
        visits.some((v: RecordData) => v.id === x.visitId),
    ),
    sum = (k: string) =>
      ledger.reduce((n: number, x: RecordData) => n + (x[k] || 0), 0);
  return (
    <>
      <Title
        title={user.role === "owner" ? "Shop performance" : "Your earnings"}
        sub="Based on recorded paid tickets. Staff-recorded cash is separate from processor-verified funds."
      />
      <Picker
        label="Location"
        items={[{ id: "all", name: "All locations" }, ...locations]}
        value={loc}
        onChange={L}
      />
      <Field label="From YYYY-MM-DD" value={from} onChangeText={F} />
      <Field label="Through YYYY-MM-DD" value={through} onChangeText={T} />
      <Card>
        <Line label="Service sales" value={dollars(sum("serviceCents"))} />
        <Line label="Tips · barber owned" value={dollars(sum("tipCents"))} />
        <Line label="Tax collected" value={dollars(sum("taxCents"))} />
        <Line label="Barber earnings" value={dollars(sum("barberCents"))} />
        {user.role === "owner" && (
          <Line label="Shop service share" value={dollars(sum("shopCents"))} />
        )}
        <Line label="Paid tickets" value={String(ledger.length)} />
        <Line
          label="Cancellations"
          value={String(
            visits.filter((v: RecordData) => v.status === "cancelled").length,
          )}
        />
      </Card>
      {state.users
        .filter(
          (u: RecordData) =>
            u.role === "barber" && (user.role === "owner" || u.id === user.id),
        )
        .map((u: RecordData) => {
          const own = visits.filter((v: RecordData) => v.barberId === u.id);
          const days = new Set(
            own
              .filter((v: RecordData) => v.paymentStatus === "paid")
              .map((v: RecordData) => v.date),
          ).size;
          return (
            <Card key={u.id}>
              <Text style={s.h2}>{u.name}</Text>
              <Line label="Days with paid work" value={String(days)} />
              <Line
                label="Blocked days"
                value={String(
                  new Set(
                    state.blocks
                      .filter(
                        (b: RecordData) =>
                          b.barberId === u.id &&
                          b.date >= from &&
                          b.date <= through,
                      )
                      .map((b: RecordData) => b.date),
                  ).size,
                )}
              />
              <Line
                label="No-show rate · closed visits"
                value={
                  (
                    (own.filter((v: RecordData) => v.status === "no_show")
                      .length /
                      Math.max(
                        1,
                        own.filter((v: RecordData) =>
                          ["completed", "no_show"].includes(v.status),
                        ).length,
                      )) *
                    100
                  ).toFixed(1) + "%"
                }
              />
              <Line
                label="Needs reassignment"
                value={String(
                  own.filter(
                    (v: RecordData) => v.status === "needs_reassignment",
                  ).length,
                )}
              />
            </Card>
          );
        })}
      <Title title="Chair rent" />
      {state.rentals.map((r: RecordData) => (
        <Card key={r.id}>
          <Text style={s.text}>
            {state.users.find((x: RecordData) => x.id === r.barberId)?.name} ·{" "}
            {r.dueDate} · {dollars(r.amountCents)}
          </Text>
          <Text style={s.muted}>{r.status}</Text>
          {user.role === "owner" && r.status === "due" && (
            <Button
              label="Record rent received"
              secondary
              disabled={busy}
              onPress={() =>
                Alert.alert("Rent received?", dollars(r.amountCents), [
                  { text: "Back" },
                  {
                    text: "Received",
                    onPress: () =>
                      void send("rental.settle", {
                        id: r.id,
                        amountCents: r.amountCents,
                      }),
                  },
                ])
              }
            />
          )}
        </Card>
      ))}
      {user.role === "owner" && (
        <>
          <Picker
            label="Rental barber"
            items={state.users.filter((u: RecordData) => u.role === "barber")}
            value={bid}
            onChange={B}
          />
          <Field
            label="Rent due date YYYY-MM-DD"
            value={due}
            onChangeText={D}
          />
          <Button
            label="Create rent invoice"
            disabled={busy || loc === "all"}
            onPress={() =>
              void send("rental.create", {
                barberId: bid,
                locationId: loc,
                dueDate: due,
              })
            }
          />
          <Text style={s.muted}>
            Choose one location and configure this barber’s chair agreement as
            rent before creating an invoice.
          </Text>
        </>
      )}
      {!!error && <Text style={s.error}>{error}</Text>}
    </>
  );
}
export function Growth() {
  const { snapshot } = usePlatform(),
    { state } = snapshot!,
    { send, error, busy } = useSubmit(),
    [title, T] = useState(""),
    [body, B] = useState(""),
    [audience, A] = useState("all"),
    [channel, C] = useState("email");
  return (
    <>
      <Title
        title="Growth & retention"
        sub="Promotions go only to signed-in customers who opted into the selected channel and marketing."
      />
      <Field label="Campaign title" value={title} onChangeText={T} />
      <Field label="Message" multiline value={body} onChangeText={B} />
      <Picker
        label="Audience"
        items={["all", "overdue", "new"].map((id) => ({ id, name: id }))}
        value={audience}
        onChange={A}
      />
      <Picker
        label="Delivery channel"
        items={["email", "sms"].map((id) => ({ id, name: id }))}
        value={channel}
        onChange={C}
      />
      <Button
        label="Save campaign draft"
        disabled={busy}
        onPress={() =>
          void send("campaign.save", { title, body, audience, channel })
        }
      />
      {state.campaigns.map((x: RecordData) => (
        <Card key={x.id}>
          <Text style={s.h2}>{x.title}</Text>
          <Text style={s.text}>{x.body}</Text>
          <Text style={s.muted}>
            {x.status} · {x.channel} · {x.recipients ?? "Not sent"}
          </Text>
          {x.status === "draft" && (
            <Button
              label="Review & queue campaign"
              disabled={busy}
              onPress={() =>
                Alert.alert(
                  "Queue promotion?",
                  `Only opted-in ${x.channel} subscribers will receive this message.`,
                  [
                    { text: "Back" },
                    {
                      text: "Queue",
                      onPress: () =>
                        void send("campaign.send", { id: x.id, confirm: true }),
                    },
                  ],
                )
              }
            />
          )}
        </Card>
      ))}
      {!!error && <Text style={s.error}>{error}</Text>}
    </>
  );
}
