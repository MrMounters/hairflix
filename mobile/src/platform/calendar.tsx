import React, { useEffect, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { RecordData, usePlatform } from "./client";
import { appointmentTime, dateNow, Picker } from "./flows";
import { Button, Chip, Field, Icon, Title, c, fonts, s } from "./ui";

const hourHeight = 68;
const timeWidth = 59;
const dateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
});
const weekdayLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
});
const arizonaTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Phoenix",
  hour: "2-digit",
  minute: "2-digit",
});
const asDate = (date: string) => new Date(date + "T12:00:00Z");
const addDays = (date: string, days: number) =>
  new Date(asDate(date).valueOf() + days * 86400000).toISOString().slice(0, 10);
const dayMinute = () => {
  const [hour, minute] = arizonaTime.format(new Date()).split(":").map(Number);
  return hour * 60 + minute;
};

type CalendarProps = {
  date: string;
  location: string;
  setDate: (date: string) => void;
  setLocation: (location: string) => void;
  showLocationPicker?: boolean;
  navigate: (kind: string, context?: RecordData) => void;
  notice: string;
};
export function StaffCalendar({
  date,
  location,
  setDate,
  setLocation,
  showLocationPicker = true,
  navigate,
  notice,
}: CalendarProps) {
  const { snapshot } = usePlatform();
  const { user, state, locations, defaults, capabilities } = snapshot!;
  const { width } = useWindowDimensions();
  const [view, setView] = useState("day");
  const [adding, setAdding] = useState(false);
  const [jump, setJump] = useState<string | null>(null);
  const [now, setNow] = useState(dayMinute);
  useEffect(() => {
    const timer = setInterval(() => setNow(dayMinute()), 30000);
    return () => clearInterval(timer);
  }, []);

  const owner = user.role === "owner";
  const shops = owner
    ? locations
    : locations.filter((shop) => user.locations.includes(shop.id));
  const workforce = state.users
    .filter(
      (barber: RecordData) =>
        barber.active &&
        barber.role === "barber" &&
        (owner || barber.id === user.id) &&
        (location === "all" || barber.locations.includes(location)),
    )
    .sort((a: RecordData, b: RecordData) => a.name.localeCompare(b.name));
  const today = dateNow(),
    selectedDate = asDate(date);
  const days = Array.from({ length: 7 }, (_, index) =>
    addDays(date, index - ((selectedDate.getUTCDay() + 6) % 7)),
  );
  const visits = state.visits.filter(
    (v: RecordData) =>
      v.date === date &&
      (location === "all" || v.locationId === location) &&
      !["cancelled", "no_show"].includes(v.status),
  );
  const blocks = state.blocks.filter(
    (block: RecordData) =>
      block.date === date &&
      workforce.some((barber: RecordData) => barber.id === block.barberId),
  );
  const roster = [...workforce];
  for (const visit of visits) {
    if (!roster.some((barber) => barber.id === visit.barberId)) {
      roster.push({
        id: visit.barberId,
        name: "Former barber",
        locations: [visit.locationId],
      });
    }
  }
  const hours = (shopId: string, barberId?: string) => {
    const scopes = ["organization", "location/" + shopId];
    if (barberId) scopes.push("barber/" + barberId);
    const availability = scopes.reduce(
      (current, scope) => ({
        ...current,
        ...state.settings.find(
          (record: RecordData) =>
            record.scope === scope && record.group === "availability",
        )?.value,
      }),
      defaults.availability,
    );
    return availability.closedDates.includes(date)
      ? null
      : (availability.week[selectedDate.getUTCDay()] as
          | [number, number]
          | null);
  };
  const columns = roster.map((barber) => {
    const shopIds = location === "all" ? barber.locations : [location];
    const ranges = shopIds.flatMap((id: string) => {
      const shop = hours(id),
        staff = hours(id, barber.id);
      if (!shop || !staff) return [];
      const start = Math.max(shop[0], staff[0]),
        end = Math.min(shop[1], staff[1]);
      return end > start ? [{ start, end }] : [];
    });
    return { barber, ranges };
  });
  const timed = [
    ...visits.map((visit: RecordData) => ({
      start: visit.start,
      end: visit.start + visit.duration,
    })),
    ...blocks.filter(
      (block: RecordData) => block.start !== 0 || block.end !== 1440,
    ),
  ];
  const firstHour = Math.floor(
    Math.min(
      540,
      ...timed.map((entry) => entry.start),
      ...columns.flatMap((column) =>
        column.ranges.map((range: RecordData) => range.start),
      ),
    ) / 60,
  );
  const lastHour = Math.ceil(
    Math.max(
      1080,
      ...timed.map((entry) => entry.end),
      ...columns.flatMap((column) =>
        column.ranges.map((range: RecordData) => range.end),
      ),
    ) / 60,
  );
  const columnWidth = Math.max(
    112,
    (Math.min(width, 780) - 42 - timeWidth) / Math.max(1, columns.length),
  );
  const ruler = Array.from(
    { length: lastHour - firstHour },
    (_, i) => firstHour + i,
  );
  const top = (minutes: number) => (minutes / 60 - firstHour) * hourHeight;
  const todayLine =
    date === today && now >= firstHour * 60 && now < lastHour * 60;
  const open = (kind: string) => {
    setAdding(false);
    navigate(kind, {
      date,
      locationId: location === "all" ? undefined : location,
      barberId: workforce.length === 1 ? workforce[0].id : undefined,
    });
  };
  const blockDetails = (block: RecordData) =>
    navigate("blockDetails", { id: block.id });
  const appointment = (v: RecordData) => navigate("visit", { id: v.id });
  return (
    <>
      <View style={[s.row, s.between, styles.header]}>
        <Title
          title="Calendar"
          sub={[
            shops.length === 1 ? shops[0].name : "",
            "Arizona time",
            capabilities.liveBooking ? "" : "Internal calendar",
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <Button
          label={adding ? "Close" : "New"}
          icon={adding ? "close" : "add"}
          secondary={adding}
          onPress={() => setAdding(!adding)}
        />
      </View>
      {adding && (
        <View style={styles.addMenu}>
          <Button
            label="Appointment"
            icon="calendar-outline"
            secondary
            onPress={() => open("booking")}
          />
          <Button
            label="Block time"
            icon="time-outline"
            secondary
            onPress={() => open("block")}
          />
          <Button
            label="Report absence"
            secondary
            onPress={() => open("absence")}
          />
        </View>
      )}
      {showLocationPicker && shops.length > 1 && (
        <Picker
          label="Location"
          items={[...shops, { id: "all", name: "All locations" }]}
          value={location}
          onChange={setLocation}
        />
      )}
      {!!notice && (
        <Text accessibilityLiveRegion="polite" style={styles.notice}>
          {notice}
        </Text>
      )}
      <View style={styles.dateLine}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous day"
          style={styles.arrow}
          onPress={() => setDate(addDays(date, -1))}
        >
          <Icon name="chevron-back" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Jump to date. Showing ${dateLabel.format(selectedDate)}`}
          accessibilityState={{ expanded: jump !== null }}
          style={styles.dateButton}
          onPress={() => setJump(jump === null ? date : null)}
        >
          <Text style={styles.selectedDate}>
            {dateLabel.format(selectedDate)}
          </Text>
          <Icon name="calendar-outline" size={16} color={c.muted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next day"
          style={styles.arrow}
          onPress={() => setDate(addDays(date, 1))}
        >
          <Icon name="chevron-forward" />
        </Pressable>
      </View>
      {jump !== null && (
        <View style={styles.addMenu}>
          <Field
            label="Jump to date (YYYY-MM-DD)"
            value={jump}
            onChangeText={setJump}
            maxLength={10}
          />
          <Button
            label="Go to date"
            disabled={
              !/^\d{4}-\d{2}-\d{2}$/.test(jump) ||
              !Number.isFinite(asDate(jump).valueOf()) ||
              asDate(jump).toISOString().slice(0, 10) !== jump
            }
            onPress={() => {
              setDate(jump);
              setJump(null);
            }}
          />
        </View>
      )}
      <View style={styles.week}>
        {days.map((day) => (
          <Pressable
            key={day}
            accessibilityRole="button"
            accessibilityLabel={dateLabel.format(asDate(day))}
            accessibilityState={{ selected: date === day }}
            onPress={() => setDate(day)}
            style={({ pressed }) => [
              styles.weekDay,
              day === date && styles.activeDay,
              pressed && { opacity: 0.72 },
            ]}
          >
            <Text
              style={[styles.weekLetter, day === date && styles.selectedLabel]}
            >
              {weekdayLabel.format(asDate(day))}
            </Text>
            <Text
              style={[styles.weekNumber, day === date && styles.selectedLabel]}
            >
              {Number(day.slice(-2))}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={[s.row, s.between, styles.toolbar]}>
        <View style={[s.row, { gap: 6 }]}>
          <Chip
            label="Day"
            selected={view === "day"}
            onPress={() => setView("day")}
          />
          <Chip
            label="Agenda"
            selected={view === "agenda"}
            onPress={() => setView("agenda")}
          />
        </View>
        <Chip label="Today" onPress={() => setDate(today)} />
      </View>
      {!roster.length ? (
        <Text style={s.muted}>No barbers are assigned to this location.</Text>
      ) : view === "day" ? (
        <ScrollView
          horizontal
          style={styles.board}
          contentContainerStyle={styles.boardContent}
        >
          <View style={{ width: timeWidth }}>
            <View style={styles.heading} />
            {ruler.map((hour) => (
              <Text key={hour} style={[styles.hour, { height: hourHeight }]}>
                {appointmentTime(hour * 60)}
              </Text>
            ))}
          </View>
          {columns.map(({ barber, ranges }) => {
            const entries = [
              ...visits.filter(
                (visit: RecordData) => visit.barberId === barber.id,
              ),
              ...blocks.filter(
                (block: RecordData) => block.barberId === barber.id,
              ),
            ];
            return (
              <View
                key={barber.id}
                style={[styles.column, { width: columnWidth }]}
              >
                <View style={styles.heading}>
                  <Text numberOfLines={1} style={styles.barberName}>
                    {barber.name}
                  </Text>
                </View>
                <View style={{ height: ruler.length * hourHeight }}>
                  {ranges.map((range: RecordData, index: number) => (
                    <View
                      key={index}
                      style={[
                        styles.working,
                        {
                          top: top(range.start),
                          height: top(range.end) - top(range.start),
                        },
                      ]}
                    />
                  ))}
                  {ruler.map((hour, index) => (
                    <View
                      key={hour}
                      style={[styles.hourRule, { top: index * hourHeight }]}
                    />
                  ))}
                  {entries.map((entry: RecordData) => {
                    const blocked = entry.end !== undefined;
                    const start = Math.max(entry.start, firstHour * 60);
                    const end = Math.min(
                      blocked ? entry.end : entry.start + entry.duration,
                      lastHour * 60,
                    );
                    const title = blocked ? entry.reason : entry.client;
                    return (
                      <Pressable
                        key={entry.id}
                        accessibilityRole="button"
                        accessibilityLabel={`${title}, ${barber.name}, ${appointmentTime(entry.start)}`}
                        onPress={() =>
                          blocked ? blockDetails(entry) : appointment(entry)
                        }
                        style={({ pressed }) => [
                          styles.event,
                          blocked && styles.blocked,
                          {
                            top: top(start) + 1,
                            height: Math.max(12, top(end) - top(start) - 2),
                          },
                          pressed && { opacity: 0.72 },
                        ]}
                      >
                        <Text numberOfLines={1} style={styles.eventTitle}>
                          {title}
                        </Text>
                        {end - start >= 30 && (
                          <Text numberOfLines={1} style={styles.eventMeta}>
                            {appointmentTime(start)}–{appointmentTime(end)}
                          </Text>
                        )}
                      </Pressable>
                    );
                  })}
                  {todayLine && (
                    <View
                      pointerEvents="none"
                      style={[styles.now, { top: top(now) }]}
                    />
                  )}
                </View>
              </View>
            );
          })}
        </ScrollView>
      ) : (
        <View style={styles.agenda}>
          {!visits.length && !blocks.length && (
            <Text style={s.muted}>
              No appointments or blocks for this date.
            </Text>
          )}
          {[...visits, ...blocks]
            .sort((a, b) => a.start - b.start)
            .map((entry) => {
              const blocked = entry.end !== undefined;
              const barber = roster.find((item) => item.id === entry.barberId);
              const title = blocked ? entry.reason : entry.client;
              return (
                <Pressable
                  key={entry.id}
                  accessibilityRole="button"
                  accessibilityLabel={title}
                  onPress={() =>
                    blocked ? blockDetails(entry) : appointment(entry)
                  }
                  style={styles.agendaRow}
                >
                  <Text style={styles.agendaTime}>
                    {blocked && entry.start === 0 && entry.end === 1440
                      ? "All day"
                      : appointmentTime(entry.start)}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.barberName}>{title}</Text>
                    <Text style={s.muted}>
                      {barber?.name} ·{" "}
                      {blocked
                        ? "Blocked"
                        : entry.services
                            .map((service: RecordData) => service.name)
                            .join(", ")}
                    </Text>
                  </View>
                  <Icon name="chevron-forward" size={17} color={c.muted} />
                </Pressable>
              );
            })}
        </View>
      )}
    </>
  );
}

export function BlockDetails({ id, done }: { id: string; done: () => void }) {
  const { snapshot, act, busy } = usePlatform();
  const block = snapshot!.state.blocks.find(
    (entry: RecordData) => entry.id === id,
  );
  if (!block) return <Text style={s.muted}>This block has been removed.</Text>;
  const barber = snapshot!.state.users.find(
    (entry: RecordData) => entry.id === block.barberId,
  );
  const full = block.start === 0 && block.end === 1440;
  return (
    <>
      <Title title={block.reason} sub={barber?.name} />
      <Text style={s.text}>
        {dateLabel.format(asDate(block.date))} ·{" "}
        {full ? "All day" : `${appointmentTime(block.start)}–${appointmentTime(block.end)}`}
      </Text>
      <Button
        label="Remove block"
        secondary
        disabled={busy}
        onPress={() =>
          void act("block.remove", { id })
            .then(done)
            .catch(() => {})
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  header: { alignItems: "flex-start", gap: 16 },
  addMenu: {
    paddingHorizontal: 14,
    paddingBottom: 12,
    marginBottom: 16,
    backgroundColor: c.panel,
    borderRadius: 12,
  },
  notice: { ...s.text, color: c.green, marginBottom: 12 },
  dateLine: { ...s.row, ...s.between, marginBottom: 8, gap: 4 },
  arrow: {
    alignItems: "center",
    justifyContent: "center",
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: c.panel,
  },
  dateButton: {
    ...s.row,
    justifyContent: "center",
    gap: 6,
    flex: 1,
    minHeight: 44,
  },
  selectedDate: {
    ...s.text,
    flexShrink: 1,
    textAlign: "center",
    fontFamily: fonts.semibold,
  },
  week: { flexDirection: "row", gap: 4, marginBottom: 16 },
  weekDay: {
    flex: 1,
    minHeight: 57,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 8,
    gap: 2,
    backgroundColor: c.panel,
  },
  activeDay: { backgroundColor: c.red },
  selectedLabel: { color: "#fff" },
  weekLetter: { ...s.muted, fontSize: 12 },
  weekNumber: {
    ...s.text,
    fontFamily: fonts.semibold,
    fontVariant: ["tabular-nums"],
  },
  toolbar: { marginBottom: 12 },
  board: {
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 12,
    backgroundColor: c.bg,
  },
  boardContent: { flexGrow: 1 },
  column: {
    borderLeftWidth: 1,
    borderColor: c.line,
    flexGrow: 1,
    flexShrink: 0,
  },
  heading: {
    height: 47,
    paddingHorizontal: 10,
    justifyContent: "center",
    backgroundColor: c.raised,
    borderBottomWidth: 1,
    borderBottomColor: c.line,
  },
  barberName: { ...s.text, fontFamily: fonts.semibold },
  hour: {
    ...s.muted,
    fontVariant: ["tabular-nums"],
    paddingLeft: 9,
    paddingTop: 4,
  },
  working: {
    position: "absolute",
    left: 0,
    right: 0,
    backgroundColor: c.panel,
  },
  hourRule: {
    position: "absolute",
    left: 0,
    right: 0,
    borderTopWidth: 1,
    borderColor: c.line,
  },
  event: {
    position: "absolute",
    left: 3,
    right: 3,
    backgroundColor: "#653541",
    borderRadius: 5,
    paddingHorizontal: 6,
    justifyContent: "center",
    overflow: "hidden",
  },
  blocked: {
    backgroundColor: "#34343d",
    borderWidth: 1,
    borderColor: "#6c6870",
  },
  eventTitle: { fontFamily: fonts.semibold, fontSize: 12, color: c.text },
  eventMeta: {
    fontFamily: fonts.regular,
    fontVariant: ["tabular-nums"],
    fontSize: 11,
    color: c.text,
  },
  now: {
    height: 2,
    backgroundColor: "#f2687e",
    position: "absolute",
    left: 0,
    right: 0,
  },
  agenda: { borderTopWidth: 1, borderColor: c.line, paddingTop: 12 },
  agendaRow: {
    ...s.row,
    borderBottomWidth: 1,
    borderColor: c.line,
    minHeight: 64,
    paddingVertical: 8,
  },
  agendaTime: { ...s.muted, fontVariant: ["tabular-nums"], width: 50 },
});
