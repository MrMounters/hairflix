import React, { useState } from "react";
import {
  Text,
  View,
  Switch,
  Image,
  Alert,
  Pressable,
  StyleSheet,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import {
  Button,
  Card,
  Chip,
  Field,
  Line,
  Title,
  Icon,
  c,
  s,
  ClientAvatar,
} from "./ui";
import { customerWeb, usePlatform, RecordData } from "./client";
export const serviceIcons: Record<
  string,
  React.ComponentProps<typeof Icon>["name"]
> = {
  cut: "cut-outline",
  beard: "person-outline",
  razor: "remove-outline",
  face: "sparkles-outline",
  brow: "eye-outline",
  wax: "flame-outline",
  kids: "happy-outline",
  dryer: "color-wand-outline",
};
export const dollars = (n: number) => "$" + ((n || 0) / 100).toFixed(2);
export const dateNow = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Phoenix",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const clockTime = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, "0") +
  ":" +
  String(n % 60).padStart(2, "0");
const appointmentDateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "short", month: "short", day: "numeric",
});
const appointmentTimeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", hour: "numeric", minute: "2-digit", hour12: true,
});
export const appointmentDate = (date: string) => appointmentDateFormat.format(new Date(date + "T12:00:00Z"));
export const appointmentTime = (minutes: number) => appointmentTimeFormat.format(minutes * 60000);
export const appointmentWhen = (date: string, minutes: number) =>
  appointmentDate(date) + " · " + appointmentTime(minutes);
export const parseTime = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  if (!/^\d{2}:\d{2}$/.test(t) || h > 23 || m > 59)
    throw Error("Use 24-hour time, for example 15:15.");
  return h * 60 + m;
};
export function Picker({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: RecordData[];
  value: string;
  onChange: (x: string) => void;
}) {
  return (
    <View>
      <Text style={s.caption}>{label}</Text>
      <View style={s.chips}>
        {items.map((x) => (
          <Chip
            key={x.id}
            label={x.name}
            selected={x.id === value}
            onPress={() => onChange(x.id)}
          />
        ))}
      </View>
    </View>
  );
}
export function useSubmit() {
  const { act, busy } = usePlatform(),
    [error, setError] = useState("");
  return {
    error,
    busy,
    setError,
    send: async (type: string, p: RecordData, done?: (v: any) => void) => {
      try {
        setError("");
        const v = await act(type, p);
        done?.(v);
      } catch (e) {
        setError((e as Error).message);
      }
    },
  };
}
export function BookingForm({
  customerId = "",
  barberId = "",
  locationId,
  initialDate,
  initialServiceIds,
  done,
}: {
  customerId?: string;
  barberId?: string;
  locationId?: string;
  initialDate?: string;
  initialServiceIds?: string[];
  done: (visit: RecordData) => void;
}) {
  const { snapshot } = usePlatform();
  const { state, user, locations, capabilities } = snapshot!;
  const { send, error, busy, setError } = useSubmit();
  const staff = user.role !== "customer";
  const barbers = state.users.filter(
    (item: RecordData) => item.role === "barber" && item.active,
  );
  const shops =
    user.role === "barber"
      ? locations.filter((shop) => user.locations.includes(shop.id))
      : locations;
  const preferredBarber = barbers.find(
    (item: RecordData) => item.id === barberId,
  );
  const [loc, L] = useState(
    locationId ||
      preferredBarber?.locations[0] ||
      user.locations[0] ||
      shops[0].id,
  );
  const [bid, B] = useState(user.role === "barber" ? user.id : barberId);
  const [cid, C] = useState(user.role === "customer" ? user.id : customerId);
  const [walk, W] = useState(false);
  const [date, D] = useState(initialDate || dateNow());
  const [time, T] = useState("10:00");
  const [services, S] = useState<string[]>(initialServiceIds || []);
  const [search, Search] = useState("");
  const [name, N] = useState("");
  const [notes, Notes] = useState("");
  const [repeat, Repeat] = useState(false);
  const [occurrences, Occurrences] = useState("2");
  const [notify, Notify] = useState(true);
  const customer = state.customers.find(
    (entry: RecordData) => entry.id === cid,
  );
  const query = search.trim().toLowerCase();
  const matches = query
    ? state.customers
        .filter((entry: RecordData) =>
          [entry.name, entry.phone, entry.email].some((field) =>
            field?.toLowerCase().includes(query),
          ),
        )
        .slice(0, 8)
    : [];
  const catalog = state.services.filter(
    (item: RecordData) =>
      item.active && item.barberId === bid && item.locationId === loc,
  );
  const selected = catalog.filter((item: RecordData) =>
    services.includes(item.id),
  );
  const total = selected.reduce(
    (sum: number, item: RecordData) => sum + item.cents,
    0,
  );
  const minutes = selected.reduce(
    (sum: number, item: RecordData) => sum + item.minutes,
    0,
  );
  const ready =
    !!bid &&
    (walk || !!cid) &&
    selected.length > 0 &&
    (walk || (date.length === 10 && time.length === 5)) &&
    (!repeat ||
      walk ||
      (/^\d+$/.test(occurrences) &&
        Number(occurrences) >= 2 &&
        Number(occurrences) <= 12));
  return (
    <>
      <Title
        title={walk ? "New walk-in" : "New appointment"}
        sub={
          capabilities.liveBooking
            ? undefined
            : "Internal calendar · Test appointments"
        }
      />
      <View style={formStyles.section}>
        {staff && (
          <Picker
            label="Visit type"
            items={[
              { id: "appointment", name: "Appointment" },
              { id: "walk-in", name: "Walk-in" },
            ]}
            value={walk ? "walk-in" : "appointment"}
            onChange={(value) => W(value === "walk-in")}
          />
        )}
        {staff &&
          (customer ? (
            <View style={formStyles.selectedCustomer}>
              <View style={{ flex: 1 }}>
                <Text style={s.label}>Customer</Text>
                <Text style={s.text}>{customer.name}</Text>
              </View>
              <Chip
                label="Change"
                onPress={() => {
                  C("");
                  Search("");
                }}
              />
            </View>
          ) : (
            <>
              <Field
                label={
                  walk
                    ? "Find an existing customer (optional)"
                    : "Find a customer"
                }
                placeholder="Search name, email or phone"
                value={search}
                onChangeText={Search}
              />
              {matches.map((entry: RecordData) => (
                <Pressable
                  key={entry.id}
                  accessibilityRole="button"
                  accessibilityLabel={entry.name}
                  onPress={() => C(entry.id)}
                  style={formStyles.option}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={s.text}>{entry.name}</Text>
                    {!!(entry.phone || entry.email) && (
                      <Text style={s.muted}>{entry.phone || entry.email}</Text>
                    )}
                  </View>
                  <Icon name="chevron-forward" size={16} color={c.muted} />
                </Pressable>
              ))}
              {!!query && !matches.length && (
                <Text style={s.muted}>No matching customers.</Text>
              )}
              {walk && (
                <Field
                  label="Walk-in name (optional)"
                  value={name}
                  onChangeText={N}
                />
              )}
            </>
          ))}
        <Picker
          label="Location"
          items={shops}
          value={loc}
          onChange={(value) => {
            L(value);
            if (
              user.role !== "barber" &&
              !barbers.some(
                (item: RecordData) =>
                  item.id === bid && item.locations.includes(value),
              )
            )
              B("");
            S([]);
          }}
        />
        {user.role !== "barber" && (
          <Picker
            label="Barber"
            items={barbers.filter((item: RecordData) =>
              item.locations.includes(loc),
            )}
            value={bid}
            onChange={(value) => {
              B(value);
              S([]);
            }}
          />
        )}
      </View>
      <View style={formStyles.section}>
        <Text accessibilityRole="header" style={formStyles.heading}>
          Services
        </Text>
        {catalog.map((item: RecordData) => {
          const checked = services.includes(item.id);
          return (
            <Pressable
              key={item.id}
              accessibilityRole="checkbox"
              accessibilityLabel={`${item.name}, ${item.minutes} minutes, ${dollars(item.cents)}`}
              accessibilityState={{ checked }}
              onPress={() =>
                S((current) =>
                  checked
                    ? current.filter((id) => id !== item.id)
                    : [...current, item.id],
                )
              }
              style={[formStyles.option, checked && formStyles.selected]}
            >
              <Icon name={serviceIcons[item.icon] || "cut-outline"} />
              <View style={{ flex: 1 }}>
                <Text style={s.text}>{item.name}</Text>
                <Text style={s.muted}>{item.minutes} min</Text>
              </View>
              <Text style={s.text}>{dollars(item.cents)}</Text>
              {checked && <Icon name="checkmark-circle" color="#f47f91" />}
            </Pressable>
          );
        })}
        {!catalog.length && (
          <Text style={s.muted}>
            {bid
              ? "This barber has no services at this location."
              : "Choose a barber to see their services."}
          </Text>
        )}
        {!!selected.length && (
          <Line label={`Subtotal · ${minutes} min`} value={dollars(total)} />
        )}
      </View>
      {!walk && (
        <View style={formStyles.section}>
          <Text accessibilityRole="header" style={formStyles.heading}>
            Date and time
          </Text>
          <View style={formStyles.fieldRow}>
            <View style={formStyles.fieldCell}>
              <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={D} />
            </View>
            <View style={formStyles.fieldCell}>
              <Field
                label="Arizona time (HH:MM)"
                value={time}
                onChangeText={T}
              />
            </View>
          </View>
          {staff && (
            <>
              <View style={s.line}>
                <Text style={s.text}>Repeat weekly</Text>
                <Switch
                  accessibilityLabel="Repeat weekly"
                  value={repeat}
                  onValueChange={Repeat}
                />
              </View>
              {repeat && (
                <Field
                  label="Total visits, 2–12"
                  keyboardType="number-pad"
                  value={occurrences}
                  onChangeText={Occurrences}
                  maxLength={2}
                />
              )}
            </>
          )}
        </View>
      )}
      {staff && (
        <View style={formStyles.section}>
          <Text accessibilityRole="header" style={formStyles.heading}>
            Notes and notifications
          </Text>
          {!!customer?.notes && (
            <>
              <Text style={s.label}>Customer notes on file</Text>
              <Text style={s.text}>{customer.notes}</Text>
            </>
          )}
          <Field
            label="Private appointment notes (optional)"
            value={notes}
            onChangeText={Notes}
            multiline
            maxLength={1000}
          />
          <View style={s.line}>
            <Text style={s.text}>Send booking notification</Text>
            <Switch
              accessibilityLabel="Send booking notification"
              value={notify}
              onValueChange={Notify}
            />
          </View>
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      <Button
        label={
          staff
            ? walk
              ? "Save walk-in"
              : "Save appointment"
            : "Confirm booking"
        }
        disabled={busy || !ready}
        onPress={() => {
          try {
            void send(
              "visit.book",
              {
                barberId: bid,
                customerId: cid,
                locationId: loc,
                walkIn: walk,
                client: name,
                date,
                start: walk ? 0 : parseTime(time),
                serviceIds: selected.map((item: RecordData) => item.id),
                ...(staff
                  ? {
                      appointmentNotes: notes,
                      notifyCustomer: notify,
                      repeatCount: repeat && !walk ? Number(occurrences) : 1,
                    }
                  : {}),
              },
              done,
            );
          } catch (error) {
            setError((error as Error).message);
          }
        }}
      />
    </>
  );
}
export function ServiceForm({
  existing,
  done,
}: {
  existing?: RecordData;
  done: () => void;
}) {
  const { snapshot } = usePlatform(),
    { user, state, locations } = snapshot!,
    { send, error, busy } = useSubmit();
  const [v, V] = useState<RecordData>(
    existing || {
      name: "",
      description: "",
      minutes: 30,
      cents: 3500,
      icon: "cut",
      category: "Haircuts",
      locationId: user.locations[0],
      barberId: user.role === "barber" ? user.id : "",
    },
  );
  const [price, Price] = useState(String(v.cents / 100));
  const set = (k: string, x: any) => V((p) => ({ ...p, [k]: x }));
  return (
    <>
      <Title title={existing ? "Edit service" : "New service"} />
      {user.role === "owner" && (
        <Picker
          label="Barber"
          items={state.users.filter((x: RecordData) => x.role === "barber")}
          value={v.barberId}
          onChange={(x) => set("barberId", x)}
        />
      )}
      <Picker
        label="Location"
        items={locations}
        value={v.locationId}
        onChange={(x) => set("locationId", x)}
      />
      {["name", "description", "category"].map((k) => (
        <Field key={k} label={k} value={v[k]} onChangeText={(x) => set(k, x)} />
      ))}
      <Field
        label="Price in dollars"
        value={price}
        keyboardType="decimal-pad"
        onChangeText={(x) => {
          Price(x);
          set("cents", Math.round(Number(x) * 100));
        }}
      />
      <Field
        label="Duration (minutes)"
        value={String(v.minutes)}
        keyboardType="number-pad"
        onChangeText={(x) => set("minutes", Number(x))}
      />
      <Picker
        label="Service icon"
        items={[
          "cut",
          "beard",
          "razor",
          "face",
          "brow",
          "wax",
          "kids",
          "dryer",
        ].map((id) => ({ id, name: id }))}
        value={v.icon}
        onChange={(x) => set("icon", x)}
      />
      {!!error && <Text style={s.error}>{error}</Text>}
      <Button
        label="Save service"
        disabled={busy}
        onPress={() => void send("service.save", v, done)}
      />
      {existing && (
        <Button
          label={v.active ? "Archive service" : "Restore service"}
          secondary
          disabled={busy}
          onPress={() =>
            void send("service.save", { ...v, active: !v.active }, done)
          }
        />
      )}
    </>
  );
}
export function BlockForm({
  absence = false,
  initialDate,
  barberId,
  locationId,
  done,
}: {
  absence?: boolean;
  initialDate?: string;
  barberId?: string;
  locationId?: string;
  done: (block: RecordData) => void;
}) {
  const { snapshot } = usePlatform();
  const { user, state } = snapshot!;
  const { send, error, busy, setError } = useSubmit();
  const [bid, B] = useState(user.role === "barber" ? user.id : barberId || "");
  const [from, F] = useState(initialDate || dateNow());
  const [through, T] = useState("");
  const [multiple, M] = useState(false);
  const [full, H] = useState(true);
  const [start, S] = useState("12:00");
  const [end, E] = useState("13:00");
  const [reason, R] = useState("");
  return (
    <>
      <Title
        title={absence ? "Report an absence" : "Block time"}
        sub={
          absence
            ? "Affected appointments will be flagged for reassignment."
            : "Blocks apply to this barber across their assigned shops."
        }
      />
      <View style={formStyles.section}>
        {user.role === "owner" && (
          <Picker
            label="Barber"
            items={state.users.filter(
              (item: RecordData) =>
                item.role === "barber" &&
                item.active &&
                (!locationId || item.locations.includes(locationId)),
            )}
            value={bid}
            onChange={B}
          />
        )}
        <Field label="Date (YYYY-MM-DD)" value={from} onChangeText={F} />
        <View style={s.line}>
          <Text style={s.text}>Multiple days</Text>
          <Switch
            accessibilityLabel="Multiple days"
            value={multiple}
            onValueChange={(value) => {
              M(value);
              if (value && !through) T(from);
            }}
          />
        </View>
        {multiple && (
          <Field
            label="Last day (YYYY-MM-DD)"
            value={through}
            onChangeText={T}
          />
        )}
      </View>
      <View style={formStyles.section}>
        {!absence && (
          <>
            <View style={s.line}>
              <Text style={s.text}>All day</Text>
              <Switch
                accessibilityLabel="All day"
                value={full}
                onValueChange={H}
              />
            </View>
            {!full && (
              <View style={formStyles.fieldRow}>
                <View style={formStyles.fieldCell}>
                  <Field
                    label="Starts (HH:MM)"
                    value={start}
                    onChangeText={S}
                  />
                </View>
                <View style={formStyles.fieldCell}>
                  <Field label="Ends (HH:MM)" value={end} onChangeText={E} />
                </View>
              </View>
            )}
          </>
        )}
        <Field
          label="Reason (optional)"
          placeholder={absence ? "Absence" : "Time off"}
          value={reason}
          onChangeText={R}
          maxLength={100}
        />
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      <Button
        label={absence ? "Report absence" : "Save block"}
        disabled={
          busy ||
          !bid ||
          from.length !== 10 ||
          (multiple && through.length !== 10)
        }
        onPress={() => {
          try {
            const allDay = absence || full;
            void send(
              absence ? "absence" : "block.save",
              {
                barberId: bid,
                from,
                through: multiple ? through : from,
                fullDay: allDay,
                start: allDay ? 0 : parseTime(start),
                end: allDay || end === "24:00" ? 1440 : parseTime(end),
                reason: reason.trim() || (absence ? "Absence" : "Time off"),
              },
              (result) => done({ ...result, date: from }),
            );
          } catch (error) {
            setError((error as Error).message);
          }
        }}
      />
    </>
  );
}

const formStyles = StyleSheet.create({
  section: {
    borderTopWidth: 1,
    borderTopColor: c.line,
    paddingTop: 16,
    marginBottom: 18,
  },
  heading: { ...s.h2, fontSize: 19 },
  fieldRow: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  fieldCell: { flex: 1, minWidth: 125 },
  option: {
    ...s.row,
    minHeight: 46,
    padding: 10,
    borderWidth: 1,
    borderColor: c.line,
    backgroundColor: c.panel,
    borderRadius: 8,
    marginBottom: 7,
  },
  selected: { borderColor: "#f47f91", backgroundColor: "#36232b" },
  selectedCustomer: { ...s.row, ...s.between, marginBottom: 14 },
});
export function VisitScreen({ id, done }: { id: string; done: () => void }) {
  const { snapshot, act } = usePlatform(),
    { user, state, locations } = snapshot!,
    { send, error, busy, setError } = useSubmit();
  const v = state.visits.find((x: RecordData) => x.id === id);
  const [date, D] = useState(v?.date || dateNow()),
    [time, T] = useState(clockTime(v?.start || 600)),
    [tip, I] = useState("0"),
    [notes, N] = useState(v?.customerNotes || ""),
    [shared, H] = useState(!!v?.shareNotesWithBarber),
    [bid, B] = useState(v?.barberId || ""),
    [rescheduling, setRescheduling] = useState(false),
    [confirmingCancel, setConfirmingCancel] = useState(false);
  if (!v) return <Text style={s.muted}>This appointment is unavailable.</Text>;
  const staff = user.role !== "customer";
  const action = (type: string, p: RecordData = {}) =>
    void send("visit." + type, { id: v.id, revision: v.revision, ...p });
  const startAt = Date.parse(`${v.date}T${clockTime(v.start)}:00-07:00`);
  const deadline = startAt - v.policy.cancellationHours * 3600000;
  const hours = Math.max(0, Math.floor((deadline - Date.now()) / 3600000));
  const visitWhen = appointmentWhen(v.date, v.start);
  const canReschedule = staff || (v.policy.allowReschedule && Date.now() <= startAt - v.policy.rescheduleHours * 3600000);
  return (
    <>
      <Title
        title={staff ? v.client : v.services.map((service: RecordData) => service.name).join(" + ")}
        sub={staff
          ? `${visitWhen} · ${v.status.replaceAll("_", " ")}`
          : [visitWhen, v.barberName && "With " + v.barberName, locations.find((location) => location.id === v.locationId)?.name].filter(Boolean).join(" · ")}
      />
      {v.status === "cancelled" && (
        <Card>
          <Text accessibilityRole="alert" style={s.h2}>Appointment cancelled</Text>
          <Text style={s.muted}>{visitWhen}</Text>
        </Card>
      )}
      <Card>
        {v.services.map((x: RecordData, i: number) => (
          <Line
            key={i}
            label={`${x.name} · ${x.minutes} min`}
            value={dollars(x.cents)}
          />
        ))}
        <Line label="Tax" value={dollars(v.taxCents)} />
        {!!v.creditCents && (
          <Line
            label="Shop-funded loyalty credit"
            value={"-" + dollars(v.creditCents)}
          />
        )}
        <Line label="Tip" value={dollars(v.tipCents)} />
        <Line label="Total" value={dollars(v.totalCents)} strong />
        {(staff || v.status === "completed") && <Line label="Approval" value={v.approvalStatus.replaceAll("_", " ")} />}
        <Line label="Payment" value={v.paymentStatus === "paid" ? "Paid" : v.status === "cancelled" ? "No payment recorded" : staff ? v.paymentStatus : "Pay at the shop"} />
        {v.source === "pilot" && (
          <Text style={s.muted}>Test appointment</Text>
        )}
      </Card>
      {staff && !!v.appointmentNotes && (
        <View style={formStyles.section}>
          <Text style={formStyles.heading}>Private appointment notes</Text>
          <Text style={s.text}>{v.appointmentNotes}</Text>
        </View>
      )}
      {user.role === "owner" && v.customerFeedback && (
        <Card>
          <Text style={s.h2}>Private customer feedback</Text>
          <Text style={s.text}>{v.customerFeedback.rating} out of 5</Text>
          {!!v.customerFeedback.note && <Text style={s.muted}>{v.customerFeedback.note}</Text>}
        </Card>
      )}
      {["booked", "needs_reassignment"].includes(v.status) && (staff || Date.now() < startAt) && (
        <>
          {!staff && canReschedule && !rescheduling &&
            <Button label="Reschedule" icon="calendar-outline" onPress={() => setRescheduling(true)} />}
          {canReschedule && (staff || rescheduling) && (
            <>
              <Field label="New date YYYY-MM-DD" value={date} onChangeText={D} />
              <Field label="New time HH:MM" value={time} onChangeText={T} />
              <Button label={staff ? "Reschedule" : "Confirm new time"} disabled={busy} onPress={() => {
                try {
                  const start = parseTime(time);
                  if (staff) action("reschedule", { date, start });
                  else void send("visit.reschedule", { id: v.id, revision: v.revision, date, start }, () => setRescheduling(false));
                } catch (e) {
                  if (staff) Alert.alert("Time", (e as Error).message);
                  else setError((e as Error).message);
                }
              }} />
            </>
          )}
          {user.role === "owner" && (
            <>
              <Picker
                label="Reassign barber · price stays as booked"
                items={state.users.filter(
                  (x: RecordData) =>
                    x.role === "barber" && x.locations.includes(v.locationId),
                )}
                value={bid}
                onChange={B}
              />
              <Button
                label="Confirm reassignment"
                secondary
                disabled={busy}
                onPress={() => {
                  try {
                    action("reassign", {
                      barberId: bid,
                      date,
                      start: parseTime(time),
                    });
                  } catch (e) {
                    Alert.alert("Time", (e as Error).message);
                  }
                }}
              />
            </>
          )}
          {confirmingCancel ? (
            <Card>
              <Text accessibilityRole="header" style={s.h2}>Cancel this appointment?</Text>
              <Text style={s.text}>{visitWhen}</Text>
              {Date.now() > deadline && (
                <Text style={s.muted}>You’re inside the shop’s cancellation notice window.</Text>
              )}
              <Button label={busy ? "Cancelling…" : "Yes, cancel appointment"} disabled={busy}
                onPress={() => void send("visit.cancel", { id: v.id, revision: v.revision }, () => setConfirmingCancel(false))} />
              <Button label="Keep appointment" secondary disabled={busy} onPress={() => {
                setError("");
                setConfirmingCancel(false);
              }} />
            </Card>
          ) : (
            <Button label="Cancel appointment" secondary disabled={busy} onPress={() => setConfirmingCancel(true)} />
          )}
          <Text style={s.muted}>
            {hours
              ? `${hours} hours left before the cancellation notice deadline.`
              : "Inside the cancellation notice window. Contact the shop about applicable terms."}
          </Text>
          {staff && v.status === "booked" && (
            <Button
              label="Start visit"
              disabled={busy}
              onPress={() => action("start")}
            />
          )}
        </>
      )}
      {staff && v.status === "booked" && (
        <Button
          label="Mark no-show (after 15 minutes)"
          secondary
          disabled={busy}
          onPress={() => action("noShow")}
        />
      )}{" "}
      {staff && v.status === "in_service" && <TicketEditor visit={v} />}
      {staff &&
        v.status === "in_service" &&
        !v.rewardId &&
        state.ledger
          .filter(
            (r: RecordData) =>
              r.kind === "loyalty-reward" &&
              r.customerId === v.customerId &&
              !r.redeemedAt &&
              !r.reservedVisitId,
          )
          .map((r: RecordData) => (
            <Button
              key={r.id}
              label={"Apply shop-funded reward · " + dollars(r.amountCents)}
              disabled={busy}
              secondary
              onPress={() => action("reward", { rewardId: r.id })}
            />
          ))}
      {staff && v.status === "in_service" && (
        <Button
          label="Finish & request customer approval"
          disabled={busy}
          onPress={() => action("request")}
        />
      )}
      {v.status === "completed" && (
        <>
          {(staff || v.approvalStatus === "requested") && <Field
            label="Optional tip ($)"
            keyboardType="decimal-pad"
            value={tip}
            onChangeText={I}
          />}
          {!staff && v.approvalStatus === "requested" && (
            <Button
              label="Approve this ticket"
              disabled={busy}
              onPress={() =>
                action("approve", { tipCents: Math.round(Number(tip) * 100) })
              }
            />
          )}{" "}
          {staff &&
            v.approvalStatus === "requested" &&
            !state.users.some((u: RecordData) => u.id === v.customerId) && (
              <Button
                label="Record in-person customer approval"
                disabled={busy}
                onPress={() =>
                  Alert.alert(
                    "Customer approval",
                    "Confirm the customer reviewed this final ticket and the optional tip in person.",
                    [
                      { text: "Back" },
                      {
                        text: "Customer approved",
                        onPress: () =>
                          action("approveInPerson", {
                            confirm: true,
                            tipCents: Math.round(Number(tip) * 100),
                          }),
                      },
                    ],
                  )
                }
              />
            )}{" "}
          {staff &&
            v.approvalStatus === "approved" &&
            v.paymentStatus === "unpaid" && (
              <Button
                label={`Record cash received · ${dollars(v.totalCents)}`}
                disabled={busy}
                onPress={() =>
                  Alert.alert(
                    "Cash received?",
                    `Record ${dollars(v.totalCents)} actually received. This does not charge a card.`,
                    [
                      { text: "Back" },
                      {
                        text: "Cash received",
                        onPress: () =>
                          action("cash", { amountCents: v.totalCents }),
                      },
                    ],
                  )
                }
              />
            )}{" "}
          {!staff && (
            <Card>
              <Field
                label="Remember this haircut"
                multiline
                value={notes}
                onChangeText={N}
              />
              <View style={s.line}>
                <Text style={s.text}>Share notes with my barber</Text>
                <Switch value={shared} onValueChange={H} />
              </View>
              <Button
                label="Save haircut notes"
                disabled={busy}
                onPress={() =>
                  void send("memory.save", { visitId: id, notes, shared })
                }
              />
              <PhotoUpload visitId={id} barberId={v.barberId} />
            </Card>
          )}
        </>
      )}
      {!!error && <Text style={s.error}>{error}</Text>}
      {staff && <Button label="Back to calendar" secondary onPress={done} />}
    </>
  );
}
export function PhotoUpload({
  visitId,
  barberId,
  profile = false,
}: {
  profile?: boolean;
  visitId?: string;
  barberId?: string;
}) {
  const { snapshot } = usePlatform(),
    { send, error, busy } = useSubmit(),
    [caption, C] = useState(""),
    [shared, S] = useState(false),
    [portfolio, P] = useState(false);
  const customer = snapshot!.user.role === "customer";
  async function pick() {
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Photo permission",
          "Allow access to a photo to upload your haircut.",
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        base64: true,
        quality: 0.25,
        allowsEditing: true,
        aspect: [1, 1],
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      const photo = await manipulateAsync(
        asset.uri,
        [
          {
            resize:
              asset.width >= asset.height ? { width: 900 } : { height: 900 },
          },
        ],
        { compress: 0.6, format: SaveFormat.JPEG, base64: true },
      );
      if (!photo.base64 || photo.base64.length > 499000) {
        Alert.alert(
          "Photo too large",
          "Choose a smaller photo or crop it more. Limit: 375 KB.",
        );
        return;
      }
      await send(
        "media.save",
        {
          visitId,
          barberId,
          profile,
          data: `data:image/jpeg;base64,${photo.base64}`,
          caption,
          sharedWithBarber: shared,
        },
        async (m) => {
          if (portfolio)
            await send("media.share", {
              id: m.id,
              sharedWithBarber: true,
              publicationRequested: true,
            });
        },
      );
    } catch (e) {
      Alert.alert("Upload failed", (e as Error).message);
    }
  }
  return (
    <>
      <Field label="Photo caption" value={caption} onChangeText={C} />
      {customer && (
        <>
          <View style={s.line}>
            <Text style={s.text}>Share photo with barber</Text>
            <Switch value={shared} onValueChange={S} />
          </View>
          <View style={s.line}>
            <Text style={[s.text, { flex: 1 }]}>
              I consent to portfolio publication after barber review
            </Text>
            <Switch value={portfolio} onValueChange={P} />
          </View>
        </>
      )}
      <Button
        label="Choose & upload photo"
        secondary
        disabled={busy || (!customer && !barberId)}
        onPress={() => void pick()}
      />
      {!!error && <Text style={s.error}>{error}</Text>}
    </>
  );
}
export function Photo({ media }: { media: RecordData }) {
  const { request } = usePlatform(),
    [data, D] = useState("");
  React.useEffect(() => {
    request("media?id=" + encodeURIComponent(media.id))
      .then((x) => D(x.data))
      .catch(() => {});
  }, [media.id]);
  return data ? (
    <Image
      source={{ uri: data }}
      accessibilityLabel={customerWeb ? "Haircut photo" : media.caption || "Haircut photo"}
      style={{ width: "100%", height: 280, borderRadius: 14, marginBottom: 12 }}
      resizeMode="contain"
    />
  ) : (
    <Text style={s.muted}>Loading photo…</Text>
  );
}

function TicketEditor({ visit }: { visit: RecordData }) {
  const { snapshot } = usePlatform(),
    { send, error, busy } = useSubmit();
  const [open, O] = useState(false),
    [lines, L] = useState<RecordData[]>(
      visit.services.map((x: RecordData) => ({
        ...x,
        price: String(x.cents / 100),
      })),
    );
  const update = (i: number, k: string, value: any) =>
    L((p) => p.map((x, j) => (i === j ? { ...x, [k]: value } : x)));
  if (!open)
    return (
      <Button
        label="Edit final ticket services"
        secondary
        onPress={() => O(true)}
      />
    );
  return (
    <Card>
      <Text style={s.h2}>Final ticket</Text>
      {lines.map((x, i) => (
        <View key={i}>
          <Field
            label={`Line ${i + 1} service`}
            value={x.name}
            onChangeText={(v) => update(i, "name", v)}
          />
          <Field
            label="Price ($)"
            value={x.price}
            keyboardType="decimal-pad"
            onChangeText={(v) => update(i, "price", v)}
          />
          <Field
            label="Minutes"
            value={String(x.minutes)}
            keyboardType="number-pad"
            onChangeText={(v) => update(i, "minutes", Number(v))}
          />
          <Button
            label="Remove service line"
            secondary
            onPress={() => L((p) => p.filter((_, j) => j !== i))}
          />
        </View>
      ))}
      <Text style={s.caption}>Add a service</Text>
      {snapshot!.state.services
        .filter(
          (x: RecordData) =>
            x.active &&
            x.barberId === visit.barberId &&
            x.locationId === visit.locationId,
        )
        .map((x: RecordData) => (
          <Chip
            key={x.id}
            label={x.name}
            onPress={() =>
              L((p) => [...p, { ...x, price: String(x.cents / 100) }])
            }
          />
        ))}
      {!!error && <Text style={s.error}>{error}</Text>}
      <Button
        label="Save revised ticket"
        disabled={busy}
        onPress={() =>
          void send(
            "visit.ticket",
            {
              id: visit.id,
              revision: visit.revision,
              lines: lines.map((x) => ({
                id: x.id,
                name: x.name,
                minutes: x.minutes,
                cents: Math.round(Number(x.price) * 100),
              })),
            },
            () => O(false),
          )
        }
      />
      <Button label="Discard changes" secondary onPress={() => O(false)} />
    </Card>
  );
}
