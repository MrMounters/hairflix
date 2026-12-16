import React, { useEffect, useState } from "react";
import {
  Image, ImageBackground, Linking, Platform, Pressable, StyleSheet, Text, View,
} from "react-native";
import { usePlatform, type RecordData } from "./client";
import { Button, Card, ClientAvatar, Field, Icon, Title, c, fonts, s } from "./ui";
import { Photo, clockTime, dollars } from "./flows";

type IconName = React.ComponentProps<typeof Icon>["name"];

export type CustomerBarber = {
  id: string;
  name: string;
  locations: string[];
  photo?: string;
  avatarMediaId?: string | null;
  bio?: string;
  specialty?: string;
  messageEnabled: boolean;
  services: Array<{ id: string; locationId: string; name: string; minutes: number; cents: number }>;
};

type Open = (page: string, params?: RecordData) => void;
type Book = (locationId?: string, barberId?: string, serviceIds?: string[]) => void;

const dayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "short", month: "short", day: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", hour: "numeric", minute: "2-digit",
});
const asset = (path: string) => (Platform.OS === "web" ? "" : "https://www.hairflixbarbershop.com") + path;
const serviceNames = (visit: RecordData) => visit.services.map((service: RecordData) => service.name).join(" + ");

function portraitLabel(visit: RecordData) {
  return visit.barberName || "Hairflix barber";
}

function dateLabel(visit: RecordData) {
  return dayFormat.format(new Date(visit.date + "T12:00:00Z"));
}

function timeLabel(visit: RecordData) {
  return timeFormat.format(new Date(visit.date + "T" + clockTime(visit.start) + ":00Z"));
}

function upcoming(visit: RecordData) {
  if (visit.status === "in_service") return true;
  return ["booked", "needs_reassignment"].includes(visit.status) &&
    Date.parse(visit.date + "T" + clockTime(visit.start + visit.duration) + ":00-07:00") >= Date.now();
}

function visitStatus(visit: RecordData) {
  switch (visit.status) {
    case "booked": return upcoming(visit) ? "Confirmed" : "Past booking";
    case "needs_reassignment": return "Shop follow-up";
    case "no_show": return "Missed";
    case "in_service": return "In progress";
    case "completed": return visit.approvalStatus === "requested" ? "Review ticket" : "Completed";
    case "cancelled": return "Cancelled";
    default: return visit.status.replaceAll("_", " ");
  }
}

export function BarberPortrait({
  barber, size = 42,
}: {
  barber: Pick<CustomerBarber, "photo" | "avatarMediaId" | "name">;
  size?: number;
}) {
  const { request } = usePlatform();
  const mediaId = barber.avatarMediaId;
  const [uploaded, setUploaded] = useState<{ id: string; data: string }>();
  useEffect(() => {
    if (!mediaId) return;
    let active = true;
    void request("media?id=" + encodeURIComponent(mediaId)).then((result) => {
      if (active) setUploaded({ id: mediaId, data: result.data });
    }).catch(() => {});
    return () => { active = false; };
  }, [mediaId]);
  const uri = uploaded && uploaded.id === mediaId ? uploaded.data : barber.photo && asset(barber.photo);
  return uri ? (
    <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.raised }} />
  ) : <ClientAvatar name={barber.name} size={size} />;
}

function MenuRow({ label, detail, icon, onPress }: {
  label: string; detail?: string; icon: IconName; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.menuRow}>
      <Icon name={icon} color={accent} />
      <View style={styles.fill}>
        <Text style={styles.rowTitle}>{label}</Text>
        {!!detail && <Text style={s.muted}>{detail}</Text>}
      </View>
      <Icon name="chevron-forward" size={17} color={c.muted} />
    </Pressable>
  );
}

function Rewards({ open }: { open?: Open }) {
  const { state, locations } = usePlatform().snapshot!;
  const earned = state.ledger.filter((item: RecordData) => item.kind === "loyalty-earned").length;
  const rewards = state.ledger.filter((item: RecordData) => item.kind === "loyalty-reward");
  const programs: RecordData[] = state.rewardsPrograms || [];
  const sameProgram = programs.length > 1 && programs.every((program) =>
    program.visits === programs[0].visits && program.creditCents === programs[0].creditCents);
  const programsToShow = sameProgram ? programs.slice(0, 1) : programs;
  const detail = programs.length ? (earned === 1 ? "1 paid visit earned" : earned + " paid visits earned") : "Rewards coming soon";
  return (
    <Card style={styles.panel}>
      {open ? <MenuRow label="The Fresh Cut Club" detail={detail} icon="gift-outline" onPress={() => open("rewards")} />
        : <View style={[s.row, styles.blockHeading]}><Icon name="gift-outline" color={accent} /><Text style={styles.heading}>The Fresh Cut Club</Text></View>}
      {programsToShow.map((program) => {
        const stamps = earned % program.visits;
        const location = locations.find((item) => item.id === program.locationId);
        return (
          <View key={program.locationId} style={styles.reward}>
            {!sameProgram && <Text style={styles.rowTitle}>{location?.name}</Text>}
            <View style={styles.stamps} accessible accessibilityLabel={stamps + " of " + program.visits + " stamps"}>
              {Array.from({ length: program.visits }, (_, index) => (
                <View key={index} style={[styles.stamp, index < stamps && styles.stamped]}>
                  {index < stamps ? <Icon name="cut-outline" size={16} color={c.bg} />
                    : index === program.visits - 1 ? <Icon name="gift-outline" size={16} color={c.muted} />
                      : <Text style={s.muted}>{index + 1}</Text>}
                </View>
              ))}
            </View>
            <Text style={s.muted}>{stamps} of {program.visits} stamps toward {dollars(program.creditCents)} in shop credit.</Text>
          </View>
        );
      })}
      {!open && !programs.length && <Text style={s.muted}>Rewards coming soon.</Text>}
      {!open && rewards.map((reward: RecordData) => (
        <View key={reward.id} style={s.line}>
          <Text style={s.text}>{dollars(reward.amountCents)} shop credit</Text>
          <Text style={s.muted}>{reward.redeemedAt ? "Redeemed" : reward.reservedVisitId ? "Applied to visit" : "Available"}</Text>
        </View>
      ))}
    </Card>
  );
}

export function CustomerRewards() {
  return <><Title title="Hairflix Rewards" /><Rewards /></>;
}

function AppointmentCard({ visit, open }: { visit: RecordData; open: Open }) {
  const { locations, state } = usePlatform().snapshot!;
  const location = locations.find((item) => item.id === visit.locationId);
  const barber = state.customerBarbers?.find((item: CustomerBarber) => item.id === visit.barberId) ||
    { name: portraitLabel(visit), photo: visit.barberPhoto };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={serviceNames(visit) + ", " + dateLabel(visit) + " at " + timeLabel(visit)}
      onPress={() => open("visit", { id: visit.id })}>
      <Card style={styles.panel}>
        <View style={[s.row, s.between, styles.visitTop]}>
          <Text style={[s.text, styles.visitDate]}>{dateLabel(visit)} · {timeLabel(visit)}</Text>
          <Text style={[styles.status, visit.status === "booked" && styles.confirmed]}>{visitStatus(visit)}</Text>
        </View>
        <Text style={styles.serviceTitle}>{serviceNames(visit)}</Text>
        <View style={s.row}>
          <BarberPortrait barber={barber} size={30} />
          <Text style={[s.muted, styles.fill]}>{barber.name} · {location?.name}</Text>
        </View>
        <View style={styles.visitFooter}>
          <Text style={s.muted}>{visit.duration} min · {dollars(visit.totalCents)}</Text>
          <Text style={styles.actionText}>{visit.approvalStatus === "requested" ? "Review ticket" : visit.paymentStatus === "paid" ? "View receipt" : "View visit"}</Text>
          <Icon name="chevron-forward" size={15} color={accent} />
        </View>
      </Card>
    </Pressable>
  );
}

export function CustomerHome({ open, book, visits }: { open: Open; book: Book; visits: () => void }) {
  const { user, state, locations } = usePlatform().snapshot!;
  const barbers: CustomerBarber[] = state.customerBarbers || [];
  const favorites = new Set(state.favoriteBarbers as string[]);
  const next = (state.visits as RecordData[]).filter(upcoming).sort((a, b) =>
    a.date.localeCompare(b.date) || a.start - b.start)[0];
  const toReview = (state.visits as RecordData[]).filter((visit) => visit.approvalStatus === "requested");
  return (
    <>
      <View style={styles.greeting}>
        <Title title={`Looking sharp, ${user.name.trim().split(/\s+/)[0]}.`} />
      </View>
      {next ? (
        <>
          <View style={[s.row, s.between, styles.blockHeading]}>
            <Text accessibilityRole="header" style={styles.heading}>Your next visit</Text>
            <Pressable accessibilityRole="button" onPress={visits} style={styles.inlineButton}><Text style={styles.actionText}>All visits</Text></Pressable>
          </View>
          <AppointmentCard visit={next} open={open} />
        </>
      ) : (
        <Card style={styles.panel}>
          <Text accessibilityRole="header" style={styles.heading}>Book your next cut</Text>
          <Text style={[s.muted, styles.supporting]}>Choose your barber and a time that works for you.</Text>
          <Button label="Book a visit" icon="calendar-outline" onPress={() => book()} />
        </Card>
      )}
      {toReview.map((visit) => (
        <Card key={visit.id} style={styles.panel}>
          <MenuRow icon="receipt-outline" label="Review your ticket" detail={serviceNames(visit)}
            onPress={() => open("visit", { id: visit.id })} />
        </Card>
      ))}
      <Pressable accessibilityRole="button" accessibilityLabel="Book a Hairflix appointment" onPress={() => book()}>
        <ImageBackground source={{ uri: asset("/assets/haircut-2.webp") }} imageStyle={styles.bannerImage} style={styles.banner}>
          <View style={styles.bannerCopy}>
            <Text style={styles.bannerTitle}>Your barber.{"\n"}Your kind of cut.</Text>
            <Icon name="arrow-forward" />
          </View>
        </ImageBackground>
      </Pressable>
      <Rewards open={open} />
      {!!barbers.length && (
        <Card style={styles.panel}>
          <Text accessibilityRole="header" style={[styles.heading, styles.blockHeading]}>Your people</Text>
          {[...barbers].sort((a, b) => Number(favorites.has(b.id)) - Number(favorites.has(a.id))).map((barber, index) => (
            <Pressable key={barber.id} accessibilityRole="button" accessibilityLabel={barber.name} onPress={() => open("barber", { id: barber.id })}
              style={[styles.menuRow, index > 0 && styles.topRule]}>
              <BarberPortrait barber={barber} />
              <View style={styles.fill}>
                <Text style={styles.rowTitle}>{barber.name}</Text>
                <Text style={s.muted}>{barber.specialty || barber.locations.map((id) => locations.find((item) => item.id === id)?.name).join(" · ")}</Text>
              </View>
              {favorites.has(barber.id) && <Icon name="heart" size={17} color={accent} />}
              <Icon name="chevron-forward" size={17} color={c.muted} />
            </Pressable>
          ))}
        </Card>
      )}
    </>
  );
}

export function CustomerVisits({ open, book }: { open: Open; book: Book }) {
  const { state } = usePlatform().snapshot!;
  const [past, setPast] = useState(false);
  const visits = (state.visits as RecordData[]).filter((visit) => upcoming(visit) !== past)
    .sort((a, b) => (past ? -1 : 1) * (a.date.localeCompare(b.date) || a.start - b.start));
  return (
    <>
      <Title title="Your appointments" />
      <View style={styles.segments}>
        {["Upcoming", "Past"].map((label, index) => (
          <Pressable key={label} accessibilityRole="tab" accessibilityState={{ selected: past === !!index }}
            onPress={() => setPast(!!index)} style={[styles.segment, past === !!index && styles.activeSegment]}>
            <Text style={past === !!index ? styles.activeText : s.muted}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {visits.map((visit) => <AppointmentCard key={visit.id} visit={visit} open={open} />)}
      {!visits.length && (
        <Card style={styles.panel}>
          <Text style={styles.heading}>{past ? "No past appointments" : "No upcoming appointments"}</Text>
          {!past && <Button label="Book a visit" icon="calendar-outline" onPress={() => book()} />}
        </Card>
      )}
      {!past && !!visits.length && <CustomerShop locationId={visits[0].locationId} />}
    </>
  );
}

export function CustomerAccount({
  open, visits, signOut,
}: { open: Open; visits: () => void; signOut: () => void }) {
  const { snapshot, busy } = usePlatform();
  const { user } = snapshot!;
  return (
    <>
      <Title title="Your account" />
      <Card style={styles.panel}>
        <Pressable onPress={() => open("account")} accessibilityRole="button" style={styles.menuRow}>
          <ClientAvatar size={56} name={user.name} />
          <View style={styles.fill}><Text style={styles.serviceTitle}>{user.name}</Text><Text style={s.muted}>Edit account details</Text></View>
          <Icon name="chevron-forward" size={17} color={c.muted} />
        </Pressable>
        <View style={styles.topRule}>
          <MenuRow label="My appointments" icon="calendar-outline" onPress={visits} />
          <MenuRow label="Payment" icon="card-outline" onPress={() => open("payments")} />
          <MenuRow label="Notification preferences" icon="notifications-outline"
            onPress={() => open("settings", { group: "notifications", scope: "user/" + user.id })} />
          <MenuRow label="Help & support" icon="chatbubble-ellipses-outline" onPress={() => open("help")} />
        </View>
      </Card>
      <Rewards open={open} />
      <Card style={styles.panel}>
        <MenuRow label="Remember this cut" detail="Photos and notes from your visits" icon="camera-outline" onPress={() => open("memories")} />
      </Card>
      <Button label="Sign out" icon="log-out-outline" secondary disabled={busy} onPress={signOut} />
    </>
  );
}

export function CustomerMemories({ open }: { open: Open }) {
  const { state } = usePlatform().snapshot!;
  const visits = (state.visits as RecordData[]).filter((visit) => visit.status === "completed")
    .sort((a, b) => b.date.localeCompare(a.date) || b.start - a.start);
  return (
    <>
      <Title title="Remember this cut" sub="Save photos and notes for your next visit." />
      {visits.map((visit) => <AppointmentCard key={visit.id} visit={visit} open={open} />)}
      {!visits.length && <Card style={styles.panel}><Text style={s.text}>After your visit, you can save photos and notes here.</Text></Card>}
      <Button label="View saved photos" secondary icon="images-outline" onPress={() => open("portfolio")} />
    </>
  );
}

export function CustomerBarberProfile({
  barber, book, message,
}: { barber: CustomerBarber; book: Book; message: (id: string) => void }) {
  const { snapshot, act, busy } = usePlatform();
  const { state, locations } = snapshot!;
  const saved = state.favoriteBarbers?.includes(barber.id);
  const serviceLocations = [...new Set(barber.services.map((service) => service.locationId))];
  const work = state.media.filter((item: RecordData) => item.barberId === barber.id && item.visibility === "public" && item.kind !== "profile");
  return (
    <>
      <Card style={styles.panel}>
        <View style={s.row}>
          <BarberPortrait barber={barber} size={82} />
          <View style={styles.fill}>
            <Text accessibilityRole="header" style={s.h1}>{barber.name}</Text>
            <Text style={s.muted}>{barber.locations.map((id) => locations.find((location) => location.id === id)?.name).join(" · ")}</Text>
            {!!barber.specialty && <Text style={s.text}>{barber.specialty}</Text>}
          </View>
        </View>
        {!!barber.bio && <Text style={[s.text, styles.supporting]}>{barber.bio}</Text>}
        {serviceLocations.map((id) => (
          <Button key={id} icon="calendar-outline" label={serviceLocations.length === 1
            ? `Book with ${barber.name}`
            : `Book at ${locations.find((location) => location.id === id)?.name || id}`}
            onPress={() => book(id, barber.id)} />
        ))}
        <View style={styles.profileActions}>
          {barber.messageEnabled && (
            <Pressable accessibilityRole="button" accessibilityLabel="Message" disabled={busy} style={styles.profileAction} onPress={() => message(barber.id)}>
              <Icon name="chatbubble-outline" size={17} /><Text style={s.text}>Message</Text>
            </Pressable>
          )}
          <Pressable accessibilityRole="button" accessibilityLabel={saved ? "Favorited" : "Favorite"}
            accessibilityState={{ selected: saved }} disabled={busy}
            style={styles.profileAction} onPress={() => void act("barber.favorite", { barberId: barber.id, saved: !saved }).catch(() => {})}>
            <Icon name={saved ? "heart" : "heart-outline"} size={18} color={saved ? accent : c.text} />
            <Text style={s.text}>{saved ? "Favorited" : "Favorite"}</Text>
          </Pressable>
        </View>
      </Card>
      {!!work.length && <Card style={styles.panel}>
        <Text accessibilityRole="header" style={[styles.heading, styles.blockHeading]}>Recent work</Text>
        {work.map((item: RecordData) => <Photo key={item.id} media={item} />)}
      </Card>}
      {!!barber.services.length && <Card style={styles.panel}>
        <Text accessibilityRole="header" style={[styles.heading, styles.blockHeading]}>Services</Text>
        {barber.services.map((service) => (
          <Pressable accessibilityRole="button" accessibilityLabel={service.name + ", " + dollars(service.cents)}
            key={service.id} style={[styles.menuRow, styles.topRule]}
            onPress={() => book(service.locationId, barber.id, [service.id])}>
            <Icon name="cut-outline" size={20} color={accent} />
            <View style={styles.fill}>
              <Text style={s.text}>{service.name}</Text>
              <Text style={s.muted}>{service.minutes} min{serviceLocations.length > 1 ? " · " + locations.find((location) => location.id === service.locationId)?.name : ""}</Text>
            </View>
            <Text style={s.text}>{dollars(service.cents)}</Text>
            <Icon name="chevron-forward" size={15} color={c.muted} />
          </Pressable>
        ))}
      </Card>}
    </>
  );
}

export function CustomerFeedback({ visit }: { visit: RecordData }) {
  const { act, busy } = usePlatform();
  const [rating, setRating] = useState(visit.customerFeedback?.rating || 0);
  const [note, setNote] = useState(visit.customerFeedback?.note || "");
  const [saved, setSaved] = useState(false);
  return (
    <Card style={styles.panel}>
      <Text accessibilityRole="header" style={styles.heading}>Private feedback</Text>
      <Text style={[s.muted, styles.supporting]}>Only shop management can see your feedback.</Text>
      <View style={styles.profileActions}>
        {[1, 2, 3, 4, 5].map((value) => (
          <Pressable key={value} accessibilityRole="button" accessibilityLabel={value + " out of 5 stars"}
            accessibilityState={{ selected: rating === value }} style={styles.profileAction}
            onPress={() => { setRating(value); setSaved(false); }}>
            <Icon name={value <= rating ? "star" : "star-outline"} size={19} color={value <= rating ? accent : c.muted} />
          </Pressable>
        ))}
      </View>
      <View style={styles.supporting}>
        <Field label="Note (optional)" value={note} multiline maxLength={1000}
          onChangeText={(value) => { setNote(value); setSaved(false); }} />
      </View>
      <Button label="Save feedback" secondary disabled={busy || !rating}
        onPress={() => void act("visit.feedback", { id: visit.id, rating, note }).then(() => setSaved(true)).catch(() => {})} />
      {saved && <Text accessibilityRole="alert" style={[s.muted, styles.supporting]}>Feedback saved.</Text>}
    </Card>
  );
}

const shops: Record<string, { address: string; photo: string; place: string }> = {
  university: { address: "1301 E University Dr · Unit 136, Tempe, AZ 85288", photo: "university.webp", place: "ChIJgfu_iskJK4cRxSu5U-2xUYg" },
  scottsdale: { address: "7349 N Vía Paseo Del Sur · Suite 520, Scottsdale, AZ 85258", photo: "scottsdale.webp", place: "ChIJwcRaf-gLK4cRz_x9htxOvTM" },
};

export function CustomerShop({ locationId }: { locationId: string }) {
  const { locations } = usePlatform().snapshot!;
  const shop = shops[locationId];
  if (!shop) return null;
  const location = locations.find((item) => item.id === locationId);
  const query = encodeURIComponent("Hairflix Barbershop " + shop.address);
  return (
    <Card style={styles.panel}>
      <View style={[s.row, styles.blockHeading]}>
        <Icon name="location-outline" color={accent} />
        <Text accessibilityRole="header" style={styles.heading}>Your shop</Text>
      </View>
      <Image source={{ uri: asset("/assets/" + shop.photo) }} style={styles.shopPhoto} />
      <Text style={styles.rowTitle}>{location?.name}</Text>
      <Text style={[s.muted, styles.supporting]}>{shop.address}</Text>
      <View style={styles.profileActions}>
        <Pressable accessibilityRole="link" style={styles.profileAction}
          onPress={() => void Linking.openURL("https://www.google.com/maps/dir/?api=1&destination=" + query + "&destination_place_id=" + shop.place)}>
          <Text style={s.text}>Google Maps</Text><Icon name="open-outline" size={14} />
        </Pressable>
        <Pressable accessibilityRole="link" style={styles.profileAction} onPress={() => void Linking.openURL("https://maps.apple.com/?daddr=" + query)}>
          <Text style={s.text}>Apple Maps</Text><Icon name="open-outline" size={14} />
        </Pressable>
      </View>
    </Card>
  );
}

const accent = "#f07786";
const originalRed = "#c52836";
const styles = StyleSheet.create({
  panel: { backgroundColor: "#1c1d20", borderColor: "#3a3c41", borderRadius: 22, marginBottom: 16, padding: 18 },
  blockHeading: { marginBottom: 10 },
  heading: { fontFamily: fonts.semibold, fontSize: 20, lineHeight: 27, color: c.text, letterSpacing: -0.45 },
  supporting: { marginTop: 7 },
  actionText: { color: accent, fontFamily: fonts.semibold, fontSize: 13 },
  fill: { flex: 1, minWidth: 0 },
  greeting: { backgroundColor: "#202024", borderColor: "#3a3c41", borderRadius: 22, borderWidth: 1, paddingHorizontal: 18, paddingTop: 17, marginBottom: 13 },
  inlineButton: { minHeight: 44, justifyContent: "center", paddingLeft: 8 },
  menuRow: { flexDirection: "row", alignItems: "center", gap: 11, minHeight: 47, paddingVertical: 10 },
  topRule: { borderTopWidth: 1, borderTopColor: "#37383e" },
  rowTitle: { color: c.text, fontSize: 15, lineHeight: 21, fontFamily: fonts.semibold },
  visitTop: { marginBottom: 10, flexWrap: "wrap" },
  visitDate: { fontSize: 13, fontFamily: fonts.semibold },
  status: { fontFamily: fonts.semibold, fontSize: 11, borderRadius: 12, color: c.muted, backgroundColor: c.raised, paddingHorizontal: 9, paddingVertical: 4 },
  confirmed: { color: "#bde6cc", backgroundColor: "#25372d" },
  serviceTitle: { fontFamily: fonts.semibold, fontSize: 19, lineHeight: 25, color: c.text, marginBottom: 6, letterSpacing: -0.3 },
  visitFooter: { borderTopWidth: 1, borderTopColor: "#37383e", paddingTop: 13, marginTop: 14, flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  banner: { backgroundColor: "#211d1c", borderRadius: 22, borderColor: "#3a3c41", borderWidth: 1, overflow: "hidden", height: 130, justifyContent: "center", marginBottom: 16 },
  bannerImage: { opacity: 0.54, resizeMode: "cover" },
  bannerCopy: { backgroundColor: "#131416", alignSelf: "flex-start", borderRadius: 14, paddingVertical: 10, paddingHorizontal: 12, marginLeft: 14, flexDirection: "row", alignItems: "center", gap: 12 },
  bannerTitle: { fontFamily: fonts.semibold, fontSize: 20, color: c.text, letterSpacing: -0.4, lineHeight: 25 },
  reward: { marginTop: 10, gap: 8 },
  stamps: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  stamp: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: "#73747e", justifyContent: "center", alignItems: "center" },
  stamped: { backgroundColor: "#f3f0e7", borderColor: "#f3f0e7" },
  segments: { flexDirection: "row", backgroundColor: "#1c1d20", borderColor: "#3a3c41", borderWidth: 1, padding: 4, gap: 4, borderRadius: 25, marginBottom: 16 },
  segment: { flex: 1, borderRadius: 20, minHeight: 42, alignItems: "center", justifyContent: "center" },
  activeSegment: { backgroundColor: originalRed },
  activeText: { color: "#fff", fontFamily: fonts.semibold, fontSize: 13 },
  profileActions: { flexDirection: "row", gap: 8, marginTop: 12, flexWrap: "wrap" },
  profileAction: { flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", flexGrow: 1, borderColor: c.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, minHeight: 44 },
  shopPhoto: { width: "100%", height: 140, borderRadius: 13, marginBottom: 12 },
});
