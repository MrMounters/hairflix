import React, { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { type RecordData, usePlatform } from "./client";
import { appointmentDate, appointmentTime, dateNow, dollars } from "./flows";
import { Button, Card, Chip, ClientAvatar, Icon, Line, Title, c, fonts, s } from "./ui";

type Open = (kind: string, params?: RecordData) => void;
type Glyph = React.ComponentProps<typeof Icon>["name"];
const accent = "#f07786";
const calDay = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" });
const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" });
const atNoon = (date: string) => new Date(date + "T12:00:00Z");
function addDays(date: string, offset: number) {
  const day = atNoon(date);
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

function useOwnerRecords(location: string) {
  const { state, locations, defaults } = usePlatform().snapshot!;
  const visits = (state.visits as RecordData[]).filter((v) => location === "all" || v.locationId === location);
  const paid = new Map<string, RecordData>(
    state.ledger.filter((item: RecordData) => item.kind === "service").map((item: RecordData) => [item.visitId, item]),
  );
  return { visits, paid, state, locations, defaults, shop: locations.find((shop) => shop.id === location)?.name || "All shops" };
}

function approvedUnpaid(visit: RecordData) {
  return visit.approvalStatus === "approved" && visit.paymentStatus !== "paid";
}

function statusFor(visit: RecordData) {
  if (visit.status === "cancelled") return "Cancelled";
  if (visit.status === "no_show") return "No-show";
  if (visit.paymentStatus === "paid") return "Paid";
  if (approvedUnpaid(visit)) return "Approved · unpaid";
  if (visit.approvalStatus === "requested") return "Awaiting approval";
  if (visit.status === "needs_reassignment") return "Needs reassignment";
  if (visit.status === "in_service") return "In the chair";
  return "Booked";
}

export function OwnerStoreSwitch({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { locations } = usePlatform().snapshot!;
  const shops = [{ id: "all", name: "All shops" }, ...locations];
  const [expanded, setExpanded] = useState(false);
  if (Platform.OS === "web") {
    return React.createElement("select", {
      value,
      "aria-label": "Filter owner views by shop",
      onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value),
      // Keep the browser's keyboard and touch picker on web.
      style: { background: c.panel, color: c.text, border: "1px solid " + c.line, borderRadius: 22,
        minHeight: 44, width: 122, padding: "0 8px", fontFamily: fonts.regular, fontSize: 13 },
    }, shops.map(({ id, name }) => React.createElement("option", { key: id, value: id }, name)));
  }
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityLabel="Filter owner views by shop" accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)} style={styles.storeButton}>
        <Text style={s.text}>{shops.find((shop) => shop.id === value)?.name}</Text>
        <Icon name="chevron-down" size={14} />
      </Pressable>
      {expanded && <View style={styles.storeOptions}>
        {shops.map((shop) => <Chip key={shop.id} label={shop.name} selected={shop.id === value}
          onPress={() => { onChange(shop.id); setExpanded(false); }} />)}
      </View>}
    </View>
  );
}

function OwnerHeading({ title, detail }: { title: string; detail?: string }) {
  return <View style={styles.heading}><Title title={title} sub={detail} /></View>;
}

export function OwnerRow({ icon, title, detail, onPress }: { icon: Glyph; title: string; detail?: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={detail ? title + ", " + detail : title}
      onPress={onPress} style={styles.menuRow}>
      <Icon name={icon} color={accent} size={20} />
      <View style={styles.fill}>
        <Text style={styles.rowTitle}>{title}</Text>
        {!!detail && <Text style={s.muted}>{detail}</Text>}
      </View>
      <Icon name="chevron-forward" size={16} color={c.muted} />
    </Pressable>
  );
}

function VisitRow({ visit, barber, location, entry, onPress }: {
  visit: RecordData; barber: string; location?: string; entry?: RecordData; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={visit.client + ", " + statusFor(visit)} onPress={onPress}
      style={styles.visit}>
      <Text style={[s.muted, styles.visitTime]}>{appointmentTime(visit.start)}</Text>
      <ClientAvatar name={visit.client} size={32} />
      <View style={styles.fill}>
        <Text style={styles.rowTitle}>{visit.client}</Text>
        <Text style={s.muted}>{barber}{location ? " · " + location : ""}</Text>
        <Text style={s.muted}>{visit.services.map((service: RecordData) => service.name).join(", ")}</Text>
        <Text style={styles.status}>{statusFor(visit)}</Text>
        {entry && <Text style={s.muted}>Barber {dollars(entry.barberCents)} · Shop {dollars(entry.shopCents)}</Text>}
      </View>
      <View style={styles.amount}>
        <Text style={s.text}>{dollars(visit.totalCents)}</Text>
        <Icon name="chevron-forward" size={14} color={c.muted} />
      </View>
    </Pressable>
  );
}

export function OwnerOverview({ location, date, setDate, open, showCalendar, showTeam, showMessages }: {
  location: string; date: string; setDate: (date: string) => void; open: Open; showCalendar: () => void; showTeam: () => void; showMessages: () => void;
}) {
  const { visits, paid, state, locations, shop } = useOwnerRecords(location);
  const { width } = useWindowDimensions();
  const { capabilities } = usePlatform().snapshot!;
  const today = dateNow();
  const current = visits.filter((visit) => visit.date === date && visit.status !== "cancelled")
    .sort((a, b) => a.start - b.start);
  const collected = (appointments: RecordData[]) => appointments.reduce((total, visit) =>
    total + (visit.paymentStatus === "paid" ? paid.get(visit.id)?.amountCents || 0 : 0), 0);
  const outstanding = current.filter(approvedUnpaid).reduce((total, visit) => total + visit.totalCents, 0);
  const metrics: { label: string; value: string | number; icon: Glyph }[] = [
    { label: "Collected", value: dollars(collected(current)), icon: "card-outline" },
    { label: "Appointments", value: current.length, icon: "calendar-outline" },
    { label: "Awaiting approval", value: current.filter((visit) => visit.approvalStatus === "requested").length, icon: "time-outline" },
    { label: "Outstanding", value: dollars(outstanding), icon: "wallet-outline" },
  ];
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(date, i - 6);
    return { day, amount: collected(visits.filter((visit) => visit.date === day && visit.status !== "cancelled")) };
  });
  const max = Math.max(1, ...week.map((day) => day.amount));
  const roster = (state.users as RecordData[]).filter((staff) => staff.active && staff.role === "barber" &&
    (location === "all" || staff.locations.includes(location))).sort((a, b) => a.name.localeCompare(b.name));
  const people = (
    <Card style={styles.panel}>
      <View style={[s.row, s.between]}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Your people</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Manage team" onPress={showTeam} style={styles.headingLink}>
          <Text style={styles.status}>Manage team</Text>
        </Pressable>
      </View>
      {roster.map((barber) => {
        const own = current.filter((visit) => visit.barberId === barber.id);
        const off = state.blocks.some((block: RecordData) => block.barberId === barber.id &&
          block.date === date && block.start === 0 && block.end === 1440);
        const status = off ? "Day off" : own.some((visit) => visit.status === "in_service")
          ? "In the chair" : own.length ? "Scheduled" : "No visits";
        return <View key={barber.id} style={styles.menuRow}>
          <ClientAvatar name={barber.name} size={34} />
          <View style={styles.fill}>
            <Text style={styles.rowTitle}>{barber.name}</Text>
            <Text style={s.muted}>{own.length} {own.length === 1 ? "visit" : "visits"} · {dollars(collected(own))} collected</Text>
          </View>
          <Text style={styles.status}>{status}</Text>
        </View>;
      })}
      {!roster.length && <Text style={s.muted}>No barbers assigned to this shop.</Text>}
    </Card>
  );
  const chart = (
    <Card style={styles.panel}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>Seven-day collections</Text>
      <Text style={s.muted}>Recorded payments by appointment date</Text>
      <View style={styles.chart} accessible accessibilityLabel={week.map(({ day, amount }) =>
        weekday.format(atNoon(day)) + " " + dollars(amount)).join(", ")}>
        {week.map(({ day, amount }) => (
          <View key={day} style={styles.barColumn}>
            <Text numberOfLines={1} style={styles.barValue}>{dollars(amount)}</Text>
            <View style={[styles.bar, { height: amount ? Math.max(4, (amount / max) * 55) : 1 }]} />
            <Text style={[s.muted, styles.barDay]}>{weekday.format(atNoon(day))}</Text>
          </View>
        ))}
      </View>
    </Card>
  );
  return (
    <>
      <OwnerHeading title="Shop overview" detail={shop + " · " + calDay.format(atNoon(date)) +
        (capabilities.liveBooking ? "" : " · Pilot")} />
      <View style={styles.days}>
        <Chip label="Previous day" onPress={() => setDate(addDays(date, -1))} />
        <Chip label="Today" selected={date === today} onPress={() => setDate(today)} />
        <Chip label="Next day" onPress={() => setDate(addDays(date, 1))} />
      </View>
      <Card style={styles.panel}>
        <View style={styles.metrics}>
          {metrics.map((metric) => (
            <View key={metric.label} style={[styles.metric, { flexBasis: width >= 950 ? "25%" : "50%" }]}>
              <Icon name={metric.icon} color={accent} size={20} />
              <View style={styles.fill}>
                <Text style={styles.metricValue}>{metric.value}</Text>
                <Text style={s.muted}>{metric.label}</Text>
              </View>
            </View>
          ))}
        </View>
      </Card>
      <View style={styles.actions}>
        <View style={styles.action}><Button icon="add" label="Add booking" onPress={() =>
          open("booking", { date, locationId: location === "all" ? undefined : location })} /></View>
        <View style={styles.action}><Button icon="calendar-outline" secondary label="Master calendar" onPress={showCalendar} /></View>
      </View>
      <View style={width >= 950 ? styles.overviewColumns : undefined}>
        <View style={styles.fill}>
          <Card style={styles.panel}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>Daily appointments</Text>
            {current.length ? current.map((visit) => (
              <VisitRow key={visit.id} visit={visit}
                barber={state.users.find((user: RecordData) => user.id === visit.barberId)?.name || "Barber"}
                location={location === "all" ? locations.find((shop) => shop.id === visit.locationId)?.name : undefined}
                onPress={() => open("visit", { id: visit.id })} />
            )) : <Text style={s.muted}>No appointments on this day.</Text>}
          </Card>
        </View>
        <View style={styles.fill}>{people}</View>
      </View>
      <View style={width >= 950 ? styles.overviewColumns : undefined}>
      <View style={styles.fill}>{chart}</View>
      <View style={styles.fill}><Card style={styles.panel}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Shop tools</Text>
        <OwnerRow icon="chatbubbles-outline" title="Shop inbox" onPress={showMessages} />
        <OwnerRow icon="star-outline" title="Private client feedback" onPress={() => open("client-feedback")} />
        <OwnerRow icon="card-outline" title="Payment records" onPress={() => open("payments-ledger")} />
        <OwnerRow icon="cut-outline" title="Barber percentages & chair rent" onPress={() => open("agreements")} />
        <OwnerRow icon="options-outline" title="Booking policy" onPress={() => open("shop-booking-policy")} />
      </Card></View>
      </View>
    </>
  );
}

export function OwnerPayments({ location, open }: { location: string; open: Open }) {
  const { visits, paid, state, locations, shop } = useOwnerRecords(location);
  const [filter, setFilter] = useState("All");
  const approved = visits.filter((visit) => visit.approvalStatus === "approved");
  const list = approved.filter((visit) => filter === "All" ||
    (filter === "Recorded" ? visit.paymentStatus === "paid" : approvedUnpaid(visit)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.start - a.start);
  const groups = timesByDay(list);
  return (
    <>
      <OwnerHeading title="Payment records" detail={shop} />
      <Card style={styles.panel}>
        <Text style={s.muted}>Approved tickets and payments recorded by staff.</Text>
        <Line label="Recorded" value={dollars(approved.reduce((sum, visit) => sum +
          (visit.paymentStatus === "paid" ? paid.get(visit.id)?.amountCents || 0 : 0), 0))} />
        <Line label="Outstanding" value={dollars(approved.filter(approvedUnpaid).reduce((sum, visit) => sum + visit.totalCents, 0))} />
        <OwnerRow icon="stats-chart-outline" title="Earnings & reports" onPress={() => open("reports", { backTo: "payments-ledger" })} />
      </Card>
      <View style={s.chips}>
        {["All", "Recorded", "Outstanding"].map((label) => (
          <Chip key={label} label={label} selected={filter === label} onPress={() => setFilter(label)} />
        ))}
      </View>
      {groups.map(([day, tickets]) => (
        <Card key={day} style={styles.panel}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>{calDay.format(atNoon(day))}</Text>
          {tickets.map((visit) => (
            <VisitRow key={visit.id} visit={visit}
              barber={state.users.find((user: RecordData) => user.id === visit.barberId)?.name || "Barber"}
              location={location === "all" ? locations.find((shop) => shop.id === visit.locationId)?.name : undefined}
              entry={paid.get(visit.id)} onPress={() => open("visit", { id: visit.id, backTo: "payments-ledger" })} />
          ))}
        </Card>
      ))}
      {!list.length && <Card style={styles.panel}><Text style={s.muted}>No {filter === "All" ? "approved" : filter.toLowerCase()} tickets at this shop.</Text></Card>}
    </>
  );
}

function timesByDay(visits: RecordData[]) {
  const grouped = new Map<string, RecordData[]>();
  for (const visit of visits) {
    if (!grouped.has(visit.date)) grouped.set(visit.date, []);
    grouped.get(visit.date)!.push(visit);
  }
  return [...grouped];
}

export function OwnerAgreements({ location, open }: { location: string; open: Open }) {
  const { state, defaults, locations, shop } = useOwnerRecords(location);
  const getMoney = (scope: string) => state.settings.find((row: RecordData) =>
    row.scope === scope && row.group === "money")?.value;
  const shopDefaults = { ...defaults.money, ...getMoney("organization") };
  const shops = locations.filter((item) => location === "all" || item.id === location);
  const summary = (terms: RecordData) => terms.rentalMode === "rent"
    ? dollars(terms.rentCents) + " chair rent / " + terms.rentPeriod
    : terms.barberPercent + "% barber · " + (100 - terms.barberPercent) + "% shop";
  return (
    <>
      <OwnerHeading title="Barber percentages & chair rent" detail={shop} />
      <Card style={styles.panel}>
        <OwnerRow icon="storefront-outline" title="Entire shop defaults" detail={summary(shopDefaults)}
          onPress={() => open("settings", { group: "money", scope: "organization", backTo: "agreements" })} />
      </Card>
      {shops.map((place) => {
        const scope = "location/" + place.id;
        const terms = { ...shopDefaults, ...getMoney(scope) };
        const barbers = state.users.filter((person: RecordData) => person.active && person.role === "barber" &&
          person.locations.includes(place.id)).sort((a: RecordData, b: RecordData) => a.name.localeCompare(b.name));
        return (
          <Card key={place.id} style={styles.panel}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>{place.name}</Text>
            <OwnerRow icon="options-outline" title="Shop agreement" detail={summary(terms)}
              onPress={() => open("settings", { group: "money", scope, backTo: "agreements" })} />
            {barbers.map((barber: RecordData) => {
              const barberScope = "barber/" + barber.id;
              return <OwnerRow key={barber.id} icon="cut-outline" title={barber.name}
                detail={summary({ ...terms, ...getMoney(barberScope) })}
                onPress={() => open("settings", { group: "money", scope: barberScope, locationId: place.id, backTo: "agreements" })} />;
            })}
          </Card>
        );
      })}
    </>
  );
}

export function OwnerManage({ open }: { open: Open }) {
  const menus: { title: string; items: [string, Glyph, string][] }[] = [
    { title: "Money", items: [
      ["Barber percentages & chair rent", "cut-outline", "agreements"],
      ["Payment records", "card-outline", "payments-ledger"],
      ["Earnings & reports", "stats-chart-outline", "reports"],
    ] },
    { title: "Shop operations", items: [
      ["Services & prices", "list-outline", "services"],
      ["Client directory", "people-outline", "customers"],
      ["Booking policy", "calendar-outline", "shop-booking-policy"],
      ["Loyalty program", "gift-outline", "shop-loyalty"],
      ["Private client feedback", "star-outline", "client-feedback"],
      ["Workspace settings", "settings-outline", "workspace-settings"],
    ] },
  ];
  return (
    <>
      <OwnerHeading title="Manage your shop" />
      {menus.map(({ title, items }) => (
        <Card key={title} style={styles.panel}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
          {items.map(([label, icon, kind]) => <OwnerRow key={kind} icon={icon} title={label} onPress={() => open(kind)} />)}
        </Card>
      ))}
    </>
  );
}

export function OwnerFeedback({ location, open }: { location: string; open: Open }) {
  const { visits, shop } = useOwnerRecords(location);
  const feedback = visits.filter((visit) => visit.customerFeedback)
    .sort((a, b) => (b.customerFeedback.at || 0) - (a.customerFeedback.at || 0));
  return (
    <>
      <OwnerHeading title="Private client feedback" detail={shop} />
      <Card style={styles.panel}>
        {feedback.length ? feedback.map((visit) => (
          <OwnerRow key={visit.id} icon="star-outline" title={visit.client}
            detail={visit.customerFeedback.rating + " / 5 · " + (visit.customerFeedback.note || appointmentDate(visit.date))}
            onPress={() => open("visit", { id: visit.id, backTo: "client-feedback" })} />
        )) : <Text style={s.muted}>No private feedback for this shop yet.</Text>}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: "#1c1d20", borderColor: "#3a3c41", borderRadius: 22, padding: 16 },
  heading: { backgroundColor: "#1c1d20", borderColor: "#3a3c41", borderWidth: 1, borderRadius: 22, paddingTop: 18, paddingHorizontal: 17, marginBottom: 16 },
  headingLink: { minHeight: 44, justifyContent: "center" },
  sectionTitle: { fontFamily: fonts.semibold, fontSize: 19, lineHeight: 25, color: c.text, marginBottom: 8 },
  days: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 14 },
  metrics: { flexDirection: "row", flexWrap: "wrap" },
  metric: { flexGrow: 0, paddingVertical: 12, paddingHorizontal: 6, flexDirection: "row", alignItems: "flex-start", gap: 8 },
  metricValue: { fontFamily: fonts.semibold, color: c.text, fontSize: 23, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: 8, marginTop: -10, marginBottom: 16, flexWrap: "wrap" },
  action: { flex: 1, minWidth: 125 },
  overviewColumns: { flexDirection: "row", alignItems: "flex-start", gap: 14 },
  fill: { flex: 1, minWidth: 0 },
  menuRow: { flexDirection: "row", alignItems: "center", gap: 11, paddingVertical: 11, minHeight: 46, borderTopWidth: 1, borderTopColor: c.line },
  visit: { flexDirection: "row", alignItems: "center", gap: 7, paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.line },
  visitTime: { minWidth: 33, fontSize: 11, fontVariant: ["tabular-nums"] },
  rowTitle: { fontFamily: fonts.semibold, color: c.text, fontSize: 15, lineHeight: 20 },
  status: { color: accent, fontFamily: fonts.regular, fontSize: 12, lineHeight: 17 },
  amount: { flexDirection: "row", alignItems: "center", gap: 3 },
  chart: { height: 98, flexDirection: "row", alignItems: "flex-end", gap: 7 },
  barColumn: { flex: 1, alignItems: "center", gap: 6 },
  bar: { width: "100%", maxWidth: 36, borderRadius: 3, backgroundColor: "#d54856" },
  barValue: { fontFamily: fonts.regular, color: c.text, fontSize: 10 },
  barDay: { fontSize: 11, textAlign: "center" },
  storeButton: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 44, paddingHorizontal: 8 },
  storeOptions: { position: "absolute", right: 0, top: 44, width: 145, padding: 8, backgroundColor: c.panel, borderColor: c.line, borderWidth: 1, borderRadius: 12, gap: 5 },
});
