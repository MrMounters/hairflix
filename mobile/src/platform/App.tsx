import React, { useState, useEffect, useRef } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import Constants from "expo-constants";
import { StatusBar } from "expo-status-bar";
import {
  Card,
  Title,
  Button,
  Chip,
  Field,
  Line,
  Icon,
  ClientAvatar,
  c,
  s,
} from "./ui";
import { customerWeb, PlatformProvider, usePlatform, RecordData } from "./client";
import { SettingsEditor, groupNames } from "./settings";
import {
  BookingForm,
  BlockForm,
  ServiceForm,
  VisitScreen,
  PhotoUpload,
  Photo,
  Picker,
  useSubmit,
  dollars,
  dateNow,
  appointmentWhen,
} from "./flows";
import { Team, Customers, Reports, Growth } from "./admin";
import { StaffCalendar, BlockDetails } from "./calendar";
import { OwnerAgreements, OwnerFeedback, OwnerManage, OwnerOverview, OwnerPayments, OwnerStoreSwitch } from "./owner";

import {
  BarberPortrait, CustomerAccount, CustomerBarberProfile, CustomerFeedback, CustomerHome, CustomerMemories,
  CustomerRewards, CustomerShop, CustomerVisits, type CustomerBarber,
} from "./customer";

const customerTabs = [
  { id: "home", label: "Home", icon: "home-outline" },
  { id: "calendar", label: "Visits", icon: "calendar-outline" },
  { id: "booking", label: "Book", icon: "add" },
  { id: "messages", label: "Messages", icon: "chatbubble-ellipses-outline" },
  { id: "settings", label: "Account", icon: "person-circle-outline" },
] as const;

function PhoneVerification({
  customer,
  admin,
  linking,
  done,
}: {
  customer?: boolean;
  admin?: boolean;
  linking?: boolean;
  done: (phone: string) => void;
}) {
  const { request, login, busy } = usePlatform();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [issue, setIssue] = useState("");
  const [working, setWorking] = useState(false);
  const purpose = customer ? "customer" : admin ? "admin-login" : linking ? "owner-link" : "owner-login";
  async function submit() {
    setWorking(true);
    setIssue("");
    try {
      if (!challengeId) {
        const result = await request("auth/sms/start", { phone, purpose, consent: true });
        setChallengeId(result.challengeId);
      } else if (linking) {
        await request("auth/sms/check", { code, challengeId, purpose });
        done(phone);
      } else {
        await login({ code, challengeId, purpose });
      }
    } catch (error) {
      setIssue((error as Error).message);
    } finally {
      setWorking(false);
    }
  }
  return (
    <>
      <Title title={customer ? "Sign in to Hairflix" : linking ? "Verify owner mobile number" : admin ? "Administrator text sign-in" : "Owner text sign-in"} />
      <Field label={customer || admin ? "Mobile number" : "Owner mobile number"} value={phone} onChangeText={setPhone}
        keyboardType="phone-pad" autoComplete="tel" editable={!challengeId && !working} />
      {challengeId ? (
        <Field label="Text code" value={code} onChangeText={setCode}
          keyboardType="number-pad" autoComplete="one-time-code" maxLength={10} />
      ) : (
        <Text style={s.muted}>Hairflix will text you a one-time code. Message and data rates may apply.</Text>
      )}
      {!!issue && <Text accessibilityRole="alert" style={s.error}>{issue}</Text>}
      <Button label={challengeId ? "Verify code" : "Text me a code"}
        disabled={working || busy || (!challengeId ? !phone.trim() : !/^\d{4,10}$/.test(code))}
        onPress={() => void submit()} />
      {!!challengeId && <Button label="Use a different number or request a new code" secondary disabled={working}
        onPress={() => { setChallengeId(""); setCode(""); setIssue(""); }} />}
    </>
  );
}
function Auth() {
  const { login, busy, error, configured, request } = usePlatform(),
    [mode, M] = useState("login"),
    [email, E] = useState(""),
    [password, P] = useState(""),
    [name, N] = useState(""),
    [code, C] = useState(""),
    [ownerSms, setOwnerSms] = useState(false),
    [adminSms, setAdminSms] = useState(false);
  useEffect(() => {
    if (configured) void request("config").then((result) => { setOwnerSms(result.ownerSms); setAdminSms(result.adminSms); }).catch(() => {});
  }, [configured]);
  if (customerWeb) return (
    <View style={{ maxWidth: 500, width: "100%", alignSelf: "center" }}>
      <Text style={[s.caption, { marginTop: 30 }]}>HAIRFLIX BARBERSHOP</Text>
      {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      <PhoneVerification customer done={() => {}} />
      <Button label="Back to booking" secondary onPress={() => window.location.assign("/book.html")} />
    </View>
  );
  if (mode === "owner-sms" || mode === "admin-sms") return (
    <View style={{ maxWidth: 500, width: "100%", alignSelf: "center" }}>
      <PhoneVerification admin={mode === "admin-sms"} done={() => {}} />
      <Button label="Back to staff sign-in" secondary onPress={() => M("login")} />
    </View>
  );
  return (
    <View style={{ maxWidth: 500, width: "100%", alignSelf: "center" }}>
      <Text style={[s.caption, { marginTop: 30 }]}>
        HAIRFLIX · THE FRESH CUT CLUB
      </Text>
      <Title
        title="Staff sign-in"
      />
      {adminSms && <Button label="Administrator sign-in by text" icon="phone-portrait-outline" onPress={() => M("admin-sms")} />}
      {ownerSms && (
        <Button
          label="Owner sign-in by text"
          icon="phone-portrait-outline"
          onPress={() => M("owner-sms")}
        />
      )}
      <View style={s.chips}>
        {[
          { id: "login", name: "Sign in" },
          { id: "register", name: "Create account" },
        ].map((x) => (
          <Chip
            key={x.id}
            label={x.name}
            selected={mode === x.id}
            onPress={() => M(x.id)}
          />
        ))}
      </View>
      {mode !== "login" && (
        <Field
          label="Your name"
          value={name}
          onChangeText={N}
          autoComplete="name"
        />
      )}
      <Field
        label="Email"
        value={email}
        onChangeText={E}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
      />
      <Field
        label="Password (12+ characters)"
        value={password}
        onChangeText={P}
        secureTextEntry
        autoComplete={mode === "login" ? "current-password" : "new-password"}
      />
      {mode !== "login" && (
        <Field
          label="Staff invitation code (customers leave blank)"
          value={code}
          onChangeText={C}
          secureTextEntry
          autoCapitalize="none"
        />
      )}
      {!configured && (
        <Text style={s.error}>
          This build needs EXPO_PUBLIC_APP_API_URL configured. No accounts or
          bookings are saved locally as a substitute.
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      <Button
        label={
          busy
            ? "Connecting…"
            : mode === "login"
              ? "Sign in"
              : "Create secure account"
        }
        disabled={busy || !configured}
        onPress={() =>
          void login({
            mode,
            email,
            password,
            name,
            inviteCode: code,
          }).catch(() => {})
        }
      />
      <Text style={[s.muted, { marginTop: 20 }]}>
        Hairflix owners and barbers can create an account with their staff invitation.
      </Text>
      <Button
        label="Privacy policy"
        secondary
        onPress={() =>
          void Linking.openURL("https://hairflix.vercel.app/privacy.html")
        }
      />
    </View>
  );
}
function AccountDetails() {
  const { snapshot, act, busy, refresh } = usePlatform(),
    [name, N] = useState(snapshot!.user.name),
    [phone, P] = useState(snapshot!.user.phone || ""),
    [verifyingOwner, setVerifyingOwner] = useState(false),
    [ownerVerified, setOwnerVerified] = useState(false);
  if (snapshot!.user.platformAdmin) return (
    <Title title="Platform administrator" sub="Sign in with the administrator mobile number." />
  );
  if (verifyingOwner) return (
    <>
      <PhoneVerification linking done={(verifiedPhone) => {
        P(verifiedPhone);
        setVerifyingOwner(false);
        setOwnerVerified(true);
        void refresh().catch(() => {});
      }} />
      <Button label="Back to account details" secondary onPress={() => setVerifyingOwner(false)} />
    </>
  );
  return (
    <>
      <Title title="Account details" />
      <Field label="Name" value={name} onChangeText={N} />
      <Field
        label="Phone (international format for texts)"
        value={phone}
        onChangeText={P}
        keyboardType="phone-pad"
      />
      <Line label="Email" value={snapshot!.user.email} />
      <Button
        label="Save account"
        disabled={busy}
        onPress={() => void act("user.update", { name, phone }).catch(() => {})}
      />
      {snapshot!.user.role === "owner" && !snapshot!.user.platformAdmin && snapshot!.capabilities.ownerSms && (
        <>
          {ownerVerified && <Text style={s.muted}>Owner text sign-in is ready.</Text>}
          <Button label="Set up owner text sign-in" secondary onPress={() => setVerifyingOwner(true)} />
        </>
      )}
      {snapshot!.user.role === "customer" && (
        <Button label="Delete my account" secondary disabled={busy} onPress={() => {
          const message = "Your profile and photos will be removed. Required transaction history is retained.";
          const remove = () => void act("account.delete", {}).catch(() => {});
          if (Platform.OS === "web") {
            if (window.confirm(message)) remove();
          } else {
            Alert.alert("Delete account?", message, [
              { text: "Keep account" },
              { text: "Delete account", style: "destructive", onPress: remove },
            ]);
          }
        }} />
      )}
    </>
  );
}
function AppContent() {
  const client = usePlatform(),
    { snapshot, loading, busy, error, act, refresh, logout, request } = client;
  const [tab, T] = useState("home"),
    [page, P] = useState<RecordData | null>(null),
    [loc, L] = useState(""),
    [notice, setNotice] = useState(""),
    [date, D] = useState(dateNow()),
    [thread, H] = useState(""),
    [text, X] = useState(""),
    [cid, C] = useState(""),
    [bid, B] = useState(""),
    [scope, S] = useState("organization"),
    [refreshing, R] = useState(false);
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const done = () => P(page?.backTo ? { kind: page.backTo } : null);
  useEffect(() => {
    if (snapshot?.user.role !== "barber") scroller.current?.scrollTo({ y: 0, animated: false });
  }, [snapshot?.user.role, tab, page, thread]);
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const data = response.notification.request.content.data || {};
        if (data.visitId) P({ kind: "visit", id: data.visitId });
        else if (data.threadId) {
          T("messages");
          H(String(data.threadId));
        } else T("notifications");
      },
    );
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!snapshot || tab !== "messages" || !thread || busy) return;
    const unread = snapshot.state.messages.some(
      (m: RecordData) =>
        m.threadId === thread && !m.readBy.includes(snapshot.user.id),
    );
    if (unread) void act("messages.read", { threadId: thread }).catch(() => {});
  }, [snapshot?.revision, tab, thread, busy]);
  if (loading)
    return (
      <SafeAreaView
        style={{ flex: 1, backgroundColor: c.bg, justifyContent: "center" }}
      >
        <ActivityIndicator color={c.red} />
      </SafeAreaView>
    );
  const invoke = (type: string, p: RecordData = {}) =>
    void act(type, p).catch(() => {});
  if (!snapshot)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <StatusBar style="light" />
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 22 }}
        >
          <Auth />
        </ScrollView>
      </SafeAreaView>
    );
  const { user, state, capabilities, locations } = snapshot;
  const navigate = (kind: string, extra: RecordData = {}) => {
    setNotice("");
    P({ kind, ...extra });
    client.clearError();
  };
  const staff = user && user.role !== "customer",
    owner = user?.role === "owner";
  const ownerLocation = loc || "all";
  const ownerSection = page && ["agreements", "payments-ledger", "reports", "client-feedback",
    "workspace-settings", "shop-booking-policy", "shop-loyalty", "settings", "services", "service", "customers", "growth"].includes(page.kind)
    ? "settings" : tab;
  const customerBarbers: CustomerBarber[] = state.customerBarbers || [];
  const selectTab = (id: string) => {
    T(id);
    P(null);
    client.clearError();
  };
  const bookCustomer = (locationId?: string, barberId?: string, serviceIds?: string[]) => {
    const rosterBarber = customerBarbers.find((barber) => barber.id === barberId && !barber.messageEnabled);
    if (!customerWeb && !rosterBarber) {
      navigate("booking", { locationId, barberId, serviceIds });
      return;
    }
    const query = new URLSearchParams();
    if (locationId) query.set("location", locationId);
    if (barberId) query.set("barber", barberId);
    serviceIds?.forEach((id) => query.append("service", id));
    const path = "/book.html" + (query.size ? "?" + query : "");
    if (Platform.OS === "web") window.location.assign(path);
    else void Linking.openURL(new URL(path, process.env.EXPO_PUBLIC_APP_API_URL || "https://www.hairflixbarbershop.com").href);
  };
  const notificationCount =
    state?.notifications.filter((n: RecordData) => !n.readAt).length || 0;
  const unread = (t: RecordData) =>
    state.messages.filter(
      (m: RecordData) =>
        m.threadId === t.id &&
        m.senderId !== user.id &&
        !m.readBy.includes(user.id),
    ).length;
  const name = (id: string) =>
    id === "shop"
      ? "Hairflix team"
      : customerBarbers.find((barber) => barber.id === id)?.name ||
        state.users.find((u: RecordData) => u.id === id)?.name ||
        state.customers.find((u: RecordData) => u.id === id)?.name ||
        "Customer";
  const goThread = (id: string) => {
    H(id);
    invoke("messages.read", { threadId: id });
  };
  const visitCard = (v: RecordData) => (
    <Pressable
      key={v.id}
      accessibilityRole="button"
      accessibilityLabel={`Appointment ${v.client} ${appointmentWhen(v.date, v.start)}`}
      onPress={() => navigate("visit", { id: v.id })}
    >
      <Card>
        <Text style={s.caption}>
          {appointmentWhen(v.date, v.start)} ·{" "}
          {locations.find((l) => l.id === v.locationId)?.name}
        </Text>
        <Text style={s.h2}>{v.client}</Text>
        <Text style={s.text}>
          {name(v.barberId)} ·{" "}
          {v.services.map((x: RecordData) => x.name).join(", ")}
        </Text>
        <View style={[s.row, s.between, { marginTop: 12 }]}>
          <Text style={s.muted}>{v.status.replaceAll("_", " ")}</Text>
          <Text style={s.text}>{dollars(v.totalCents)}</Text>
        </View>
        {v.source === "pilot" && <Text style={s.muted}>Internal pilot</Text>}
      </Card>
    </Pressable>
  );
  async function push() {
    try {
      if (!Device.isDevice || Platform.OS === "web")
        throw Error(
          "Push registration needs a physical iPhone or Android development build.",
        );
      const projectId =
        Constants.expoConfig?.extra?.eas?.projectId ||
        Constants.easConfig?.projectId;
      if (!projectId) throw Error("Link this app to an EAS project first.");
      if (Platform.OS === "android")
        await Notifications.setNotificationChannelAsync("default", {
          name: "Hairflix",
          importance: Notifications.AndroidImportance.HIGH,
        });
      const result = await Notifications.requestPermissionsAsync();
      if (result.status !== "granted")
        throw Error("Notifications are disabled in device settings.");
      const token = await Notifications.getExpoPushTokenAsync({ projectId });
      await act("device.register", { token: token.data });
      Alert.alert(
        "Notifications enabled",
        "This phone is registered for Hairflix updates.",
      );
    } catch (e) {
      Alert.alert("Notification setup", (e as Error).message);
    }
  }
  function home() {
    if (!staff) return <CustomerHome open={navigate} book={bookCustomer} visits={() => selectTab("calendar")} />;
    if (owner) return <OwnerOverview location={ownerLocation} date={date} setDate={D} open={navigate}
      showCalendar={() => selectTab("calendar")} showTeam={() => selectTab("team")}
      showMessages={() => selectTab("messages")} />;
    const attention = state.visits.filter(
      (v: RecordData) =>
        v.status === "needs_reassignment" ||
        (v.approvalStatus === "requested" && user.role === "customer"),
    );
    return (
      <>
        <Title
          title={`Welcome, ${user.name.split(" ")[0]}.`}
          sub={
            owner
              ? "Two locations. One clear view."
              : "Your chair. Your clients. Your day."
          }
        />
        {!capabilities.liveBooking && (
          <Card>
            <Text style={s.text}>Internal pilot</Text>
            <Text style={s.muted}>Appointments in this workspace are for testing.</Text>
          </Card>
        )}
        <View style={s.chips}>
          <Chip
            label={`${notificationCount} unread updates`}
            onPress={() => T("notifications")}
          />
          <Chip label="New booking" onPress={() => navigate("booking")} />
          <Chip label="Time off" onPress={() => navigate("block")} />
        </View>
        {attention.length > 0 && <Title title="Needs attention" />}
        {attention.map(visitCard)}
        <Title title="Coming up" />
        {state.visits
          .filter(
            (v: RecordData) => v.date >= dateNow() && v.status === "booked",
          )
          .sort((a: RecordData, b: RecordData) =>
            (a.date + a.start).localeCompare(b.date + b.start),
          )
          .slice(0, 6)
          .map(visitCard)}
        {!state.visits.length && (
          <Card>
            <Text style={s.muted}>
              No appointments yet. Staff can configure services and availability
              before creating a booking.
            </Text>
          </Card>
        )}
      </>
    );
  }
  function calendar() {
    if (!staff) return <CustomerVisits open={navigate} book={bookCustomer} />;
    return (
      <StaffCalendar
        date={date}
        location={owner ? ownerLocation : loc || user.locations[0]}
        showLocationPicker={!owner}
        notice={notice}
        setDate={(day) => { D(day); setNotice(""); }}
        setLocation={(location) => { L(location); setNotice(""); }}
        navigate={navigate}
      />
    );
  }
  function messages() {
    const current = state.threads.find((x: RecordData) => x.id === thread);
    if (current)
      return (
        <>
          <Button label="All conversations" secondary onPress={() => H("")} />
          <Title
            title={
              user.role === "customer"
                ? name(current.barberId)
                : name(current.customerId)
            }
            sub="Hairflix messages"
          />
          {state.messages
            .filter((m: RecordData) => m.threadId === thread)
            .sort((a: RecordData, b: RecordData) => a.at - b.at)
            .map((m: RecordData) => (
              <View
                key={m.id}
                style={{
                  alignSelf: m.senderId === user.id ? "flex-end" : "flex-start",
                  backgroundColor: m.senderId === user.id ? "#49222c" : c.panel,
                  borderRadius: 18,
                  padding: 16,
                  marginBottom: 10,
                  maxWidth: "92%",
                }}
              >
                <Text style={s.caption}>{name(m.senderId)}</Text>
                <Text style={s.text}>{m.text}</Text>
                {m.appointment && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => navigate("visit", { id: m.appointment.id })}
                  >
                    <Text style={[s.link, { paddingBottom: 0 }]}>
                      {appointmentWhen(m.appointment.date, m.appointment.start)} ·{" "}
                      {m.appointment.status.replaceAll("_", " ")} →
                    </Text>
                  </Pressable>
                )}
                <Text style={s.muted}>
                  {new Date(m.at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </Text>
              </View>
            ))}
          <Field label="Message" value={text} onChangeText={X} multiline />
          <Button
            label="Send message"
            disabled={busy || !text.trim()}
            onPress={() =>
              void act("message.send", { threadId: thread, text })
                .then(() => X(""))
                .catch(() => {})
            }
          />
          {staff && current.barberId !== "shop" && (
            <Button
              label="Create booking in this conversation"
              secondary
              onPress={() =>
                navigate("booking", {
                  customerId: current.customerId,
                  barberId: current.barberId,
                })
              }
            />
          )}
          {state.visits
            .filter(
              (v: RecordData) =>
                v.customerId === current.customerId &&
                v.barberId === current.barberId &&
                ["booked", "needs_reassignment"].includes(v.status),
            )
            .map((v: RecordData) => (
              <Button
                key={v.id}
                label={`Reschedule ${appointmentWhen(v.date, v.start)}`}
                secondary
                onPress={() => navigate("visit", { id: v.id })}
              />
            ))}
        </>
      );
    const sorted = [...state.threads].sort(
      (a: RecordData, b: RecordData) => unread(b) - unread(a),
    );
    return (
      <>
        <Title
          title="Messages"
          sub="Shop conversations and appointment updates."
        />
        {sorted.some((t) => unread(t) > 0) && (
          <Text style={s.caption}>Unread</Text>
        )}
        {sorted.map((t: RecordData) => (
          <Pressable
            key={t.id}
            accessibilityRole="button"
            onPress={() => goThread(t.id)}
          >
            <Card>
              <View style={s.row}>
                {!staff && customerBarbers.some((barber) => barber.id === t.barberId)
                  ? <BarberPortrait barber={customerBarbers.find((barber) => barber.id === t.barberId)!} />
                  : <ClientAvatar name={name(staff ? t.customerId : t.barberId)} />}
                <View style={{ flex: 1 }}>
                  <Text style={s.h2}>
                    {name(user.role === "customer" ? t.barberId : t.customerId)}
                  </Text>
                  <Text style={s.muted}>
                    {state.messages
                      .filter((m: RecordData) => m.threadId === t.id)
                      .at(-1)?.text || "Start a conversation"}
                  </Text>
                </View>
                {unread(t) > 0 && (
                  <View
                    style={{
                      backgroundColor: c.red,
                      padding: 8,
                      borderRadius: 20,
                    }}
                  >
                    <Text style={s.text}>{unread(t)}</Text>
                  </View>
                )}
              </View>
            </Card>
          </Pressable>
        ))}
        <Title title="New conversation" />
        {user.role !== "customer" && (
          <Picker
            label="Customer"
            items={state.customers}
            value={cid}
            onChange={C}
          />
        )}{" "}
        {user.role !== "barber" && (
          <Picker
            label="Barber"
            items={state.users.filter((x: RecordData) => x.role === "barber")}
            value={bid}
            onChange={B}
          />
        )}
        <Button
          label="Open conversation"
          disabled={busy}
          onPress={() =>
            void act("thread.create", { customerId: cid, barberId: bid })
              .then((t) => H(t.id))
              .catch(() => {})
          }
        />
      </>
    );
  }
  function notifications() {
    return (
      <>
        <Title title="Your updates" />
        <Button
          label="Enable notifications on this phone"
          secondary
          onPress={() => void push()}
        />
        {state.notifications
          .sort((a: RecordData, b: RecordData) => b.at - a.at)
          .map((n: RecordData) => (
            <Pressable
              key={n.id}
              accessibilityRole="button"
              onPress={() => {
                invoke("notification.read", { id: n.id });
                if (n.link.visitId) navigate("visit", { id: n.link.visitId });
                else if (n.link.threadId) {
                  T("messages");
                  goThread(n.link.threadId);
                }
              }}
            >
              <Card>
                <View style={s.row}>
                  {!n.readAt && (
                    <View
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: 5,
                        backgroundColor: c.red,
                      }}
                    />
                  )}
                  <Text style={s.h2}>{n.title}</Text>
                </View>
                <Text style={s.text}>{n.body}</Text>
                <Text style={s.muted}>{new Date(n.at).toLocaleString()}</Text>
              </Card>
            </Pressable>
          ))}
      </>
    );
  }
  function settings() {
    if (!staff) return (
      <CustomerAccount open={navigate} visits={() => selectTab("calendar")}
        signOut={() => void logout().then(() => selectTab("home")).catch(() => {})} />
    );
    const scopes = owner
      ? [
          { id: "organization", name: "Entire shop" },
          ...locations.map((l) => ({ id: "location/" + l.id, name: l.name })),
          ...state.users
            .filter((x: RecordData) => x.role === "barber")
            .map((u: RecordData) => ({ id: "barber/" + u.id, name: u.name })),
        ]
      : [{ id: "barber/" + user.id, name: "Your profile" }];
    return (
      <>
        <Title
          title="Settings"
          sub="Changes are saved to the server and shared across your signed-in devices."
        />
        {staff && (
          <>
            <Picker
              label="Apply settings to"
              items={scopes}
              value={scope}
              onChange={S}
            />
            {(owner
              ? [
                  "business",
                  "booking",
                  "availability",
                  "money",
                  "retention",
                  ...(scope.startsWith("barber/") ? ["profile"] : []),
                ]
              : ["profile", "availability"]
            ).map((g) => (
              <Button
                key={g}
                label={groupNames[g]}
                secondary
                icon={
                  g === "availability"
                    ? "calendar-outline"
                    : g === "money"
                      ? "wallet-outline"
                      : "options-outline"
                }
                onPress={() =>
                  navigate("settings", {
                    group: g,
                    scope: owner ? scope : "barber/" + user.id,
                  })
                }
              />
            ))}
          </>
        )}
        <Button
          label="Notification preferences"
          secondary
          icon="notifications-outline"
          onPress={() =>
            navigate("settings", {
              group: "notifications",
              scope: "user/" + user.id,
            })
          }
        />
        <Button
          label="Account details"
          secondary
          icon="person-outline"
          onPress={() => navigate("account")}
        />
        {staff && (
          <>
            <Button
              label="Services & prices"
              secondary
              icon="cut-outline"
              onPress={() => navigate("services")}
            />
            <Button
              label="Portfolio"
              secondary
              icon="images-outline"
              onPress={() => navigate("portfolio")}
            />
            <Button
              label="Customers"
              secondary
              icon="people-outline"
              onPress={() => navigate("customers")}
            />
            <Button
              label="Earnings & reports"
              secondary
              icon="bar-chart-outline"
              onPress={() => navigate("reports")}
            />
          </>
        )}
        {owner && (
          <>
            <Button
              label="Team & invitations"
              secondary
              icon="people-circle-outline"
              onPress={() => navigate("team")}
            />
            <Button
              label="Campaigns"
              secondary
              icon="megaphone-outline"
              onPress={() => navigate("growth")}
            />
            <Button
              label="Connections & delivery log"
              secondary
              icon="link-outline"
              onPress={() => navigate("connections")}
            />
            <Button
              label="Activity log"
              secondary
              icon="list-outline"
              onPress={() => navigate("audit")}
            />
          </>
        )}
        <Button
          label="Help & support"
          secondary
          icon="help-circle-outline"
          onPress={() => navigate("help")}
        />
        <Button
          label="Sign out"
          secondary
          icon="log-out-outline"
          disabled={busy}
          onPress={() => void logout().then(() => selectTab("home")).catch(() => {})}
        />
      </>
    );
  }
  function content() {
    if (!page)
      return tab === "home"
        ? home()
        : tab === "calendar"
          ? calendar()
          : tab === "messages"
            ? messages()
            : tab === "notifications"
              ? notifications()
              : tab === "team" && owner
                ? <Team location={ownerLocation} onOpenInvite={() => scroller.current?.scrollTo({ y: 0, animated: true })} onProfile={(id) => navigate("settings", { group: "profile", scope: "barber/" + id })} />
                : owner ? <OwnerManage open={navigate} /> : settings();
    switch (page.kind) {
      case "booking":
        return (
          <BookingForm
            done={(visit) => {
              if (staff && tab === "calendar") {
                D(visit.date);
                L(visit.locationId);
                setNotice(
                  visit.bookedCount
                    ? `${visit.bookedCount} appointments saved.`
                    : "Appointment saved.",
                );
              }
              done();
            }}
            customerId={page.customerId}
            barberId={page.barberId}
            locationId={page.locationId}
            initialDate={page.date}
            initialServiceIds={page.serviceIds}
          />
        );
      case "block":
      case "absence":
        return (
          <BlockForm
            absence={page.kind === "absence"}
            initialDate={page.date}
            locationId={page.locationId}
            barberId={page.barberId}
            done={(block) => {
              if (tab === "calendar") {
                D(block.date);
                setNotice(
                  page.kind === "absence" ? "Absence saved." : "Time blocked.",
                );
              }
              done();
            }}
          />
        );
      case "blockDetails":
        return <BlockDetails id={page.id} done={done} />;
      case "visit": {
        const visit = state.visits.find((v: RecordData) => v.id === page.id);
        const barber = customerBarbers.find((item) => item.id === visit?.barberId);
        const bookAgain = !!barber?.services.some((service) => service.locationId === visit?.locationId);
        return (
          <>
            <VisitScreen id={page.id} done={done} />
            {!staff && visit?.status === "completed" && (
              <>
                {bookAgain && <Button label="Book again" icon="calendar-outline" onPress={() =>
                  bookCustomer(visit.locationId, visit.barberId, visit.services.map((service: RecordData) => service.id))} />}
                <CustomerFeedback visit={visit} />
              </>
            )}
            {!staff && visit && <CustomerShop locationId={visit.locationId} />}
          </>
        );
      }
      case "settings":
        return (
          <SettingsEditor group={page.group} scope={page.scope} locationId={page.locationId} done={done} />
        );
      case "account":
        return <AccountDetails />;
      case "team":
        return (
          <Team location={ownerLocation} onOpenInvite={() => scroller.current?.scrollTo({ y: 0, animated: true })}
            onProfile={(id) =>
              navigate("settings", { group: "profile", scope: "barber/" + id })
            }
          />
        );
      case "customers":
        return <Customers />;
      case "reports":
        return <Reports key={ownerLocation} initialLocation={owner ? ownerLocation : "all"} />;
      case "agreements":
        return owner ? <OwnerAgreements location={ownerLocation} open={navigate} /> : null;
      case "payments-ledger":
        return owner ? <OwnerPayments key={ownerLocation} location={ownerLocation} open={navigate} /> : null;
      case "client-feedback":
        return owner ? <OwnerFeedback location={ownerLocation} open={navigate} /> : null;
      case "workspace-settings":
        return owner ? settings() : null;
      case "shop-booking-policy":
      case "shop-loyalty":
        return owner ? <SettingsEditor
          group={page.kind === "shop-loyalty" ? "retention" : "booking"}
          scope={ownerLocation === "all" ? "organization" : "location/" + ownerLocation} done={done} /> : null;
      case "growth":
        return <Growth />;
      case "service":
        return (
          <ServiceForm
            existing={page.existing}
            done={() => P({ kind: "services" })}
          />
        );
      case "services":
        return (
          <>
            <Title
              title="Services & prices"
              sub="Booked services keep their price and duration even after edits."
            />
            <Button label="Add service" onPress={() => navigate("service")} />
            {state.services
              .filter((x: RecordData) => owner || x.barberId === user.id)
              .map((x: RecordData) => (
                <Pressable
                  key={x.id}
                  onPress={() => navigate("service", { existing: x })}
                >
                  <Card>
                    <Text style={s.h2}>{x.name}</Text>
                    <Text style={s.muted}>
                      {name(x.barberId)} · {x.minutes} min · {dollars(x.cents)}{" "}
                      · {x.active ? "Active" : "Archived"}
                    </Text>
                  </Card>
                </Pressable>
              ))}
          </>
        );
      case "barber": {
        const barber = customerBarbers.find((item) => item.id === page.id);
        if (!barber) return <Text style={s.muted}>This barber is unavailable.</Text>;
        return <CustomerBarberProfile barber={barber} book={bookCustomer} message={(id) => {
          void act("thread.create", { barberId: id }).then((conversation) => {
            H(conversation.id);
            selectTab("messages");
          }).catch(() => {});
        }} />;
      }
      case "rewards":
        return <CustomerRewards />;
      case "memories":
        return <CustomerMemories open={navigate} />;
      case "payments":
        return (
          <>
            <Title title="Payment" />
            <Card>
              <Text style={s.h2}>Pay at the shop</Text>
              <Text style={s.muted}>Receipts for recorded payments are in Visits.</Text>
              <Button label="View my appointments" secondary onPress={() => selectTab("calendar")} />
            </Card>
          </>
        );
      case "portfolio":
        return (
          <>
            <Title
              title={staff ? "Portfolio" : "Your haircut photos"}
              sub="Customer photos stay private unless explicitly shared. Publication requests require barber review."
            />
            {!staff && !state.media.some((m: RecordData) => m.ownerId === user.id) &&
              <Card><Text style={s.muted}>Photos you save with your visits will appear here.</Text></Card>}
            {user.role === "barber" && (
              <Card>
                <Text style={s.h2}>Your profile photo</Text>
                <PhotoUpload barberId={user.id} profile />
              </Card>
            )}
            {owner && (
              <Picker
                label="Portfolio barber"
                items={state.users.filter(
                  (u: RecordData) => u.role === "barber",
                )}
                value={bid}
                onChange={B}
              />
            )}
            {staff && (
              <PhotoUpload
                key={user.role === "barber" ? user.id : bid}
                barberId={user.role === "barber" ? user.id : bid}
              />
            )}{" "}
            {state.media.filter((m: RecordData) => staff || m.ownerId === user.id).map((m: RecordData) => (
              <Card key={m.id}>
                <Photo media={m} />
                <Text style={s.text}>{m.caption}</Text>
                <Text style={s.muted}>{m.visibility}</Text>
                {staff && m.publicationRequested && (
                  <>
                    <Button
                      label="Approve for portfolio"
                      disabled={busy}
                      onPress={() =>
                        invoke("media.publish", { id: m.id, approved: true })
                      }
                    />
                    <Button
                      label="Keep private"
                      secondary
                      disabled={busy}
                      onPress={() =>
                        invoke("media.publish", { id: m.id, approved: false })
                      }
                    />
                  </>
                )}
                {m.ownerId === user.id && (
                  <>
                    <Button
                      label="Remove photo"
                      secondary
                      disabled={busy}
                      onPress={() => invoke("media.remove", { id: m.id })}
                    />
                    {!staff && (
                      <Button
                        label="Revoke sharing & publication"
                        secondary
                        disabled={busy}
                        onPress={() =>
                          invoke("media.share", {
                            id: m.id,
                            sharedWithBarber: false,
                            publicationRequested: false,
                          })
                        }
                      />
                    )}
                  </>
                )}
              </Card>
            ))}
          </>
        );
      case "audit":
        return (
          <>
            <Title title="Activity log" />
            {state.audit
              .sort((a: RecordData, b: RecordData) => b.at - a.at)
              .slice(0, 100)
              .map((a: RecordData) => (
                <Card key={a.id}>
                  <Text style={s.text}>{a.type}</Text>
                  <Text style={s.muted}>
                    {name(a.actorId)} · {new Date(a.at).toLocaleString()}
                  </Text>
                  <Text selectable style={s.muted}>
                    {a.recordId}
                  </Text>
                </Card>
              ))}
          </>
        );
      case "connections":
        return (
          <>
            <Title
              title="Connections"
              sub="These indicators report configured capabilities. Saving a preference does not connect a provider."
            />
            {Object.entries(capabilities).map(([k, v]) => (
              <Line
                key={k}
                label={k}
                value={v ? "Available" : "Not connected"}
              />
            ))}
            <Text style={s.muted}>
              Stripe, Wallet, Tap to Pay, Instagram, WhatsApp, gift cards and
              memberships need separate provider implementation and credentials.
              Hairflix web bookings appear in your calendar.
            </Text>
            <Button
              label="Process queued notifications"
              disabled={busy}
              onPress={() =>
                request("delivery", {})
                  .then(() => refresh())
                  .catch((e) => Alert.alert("Delivery", e.message))
              }
            />
            <Title title="Delivery log" />
            {state.outbox
              .slice(-60)
              .reverse()
              .map((x: RecordData) => (
                <Card key={x.id}>
                  <Text style={s.text}>
                    {x.channel} · {x.status}
                  </Text>
                  <Text style={s.muted}>
                    {x.reason || "Waiting for delivery worker"}
                  </Text>
                </Card>
              ))}
          </>
        );
      case "help":
        return (
          <>
            <Title title="How can we help?" />
            <Button
              label="Message your barber"
              onPress={() => {
                done();
                T("messages");
              }}
            />
            <Button
              label="Message shop"
              secondary
              disabled={busy}
              onPress={() =>
                void act("thread.create", { shop: true })
                  .then((t) => {
                    done();
                    T("messages");
                    H(t.id);
                  })
                  .catch(() => {})
              }
            />
            <Button
              label="Shop contact details"
              secondary
              onPress={() =>
                void Linking.openURL("https://www.hairflixbarbershop.com/")
              }
            />
            <Button
              label="Privacy policy"
              secondary
              onPress={() =>
                void Linking.openURL("https://hairflix.vercel.app/privacy.html")
              }
            />
          </>
        );
      default:
        return null;
    }
  }
  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: c.bg }}
      edges={["top", "left", "right", "bottom"]}
    >
      <StatusBar style="light" />
      <View
        style={[
          s.row,
          s.between,
          { padding: owner ? 12 : 18, borderBottomColor: c.line, borderBottomWidth: 1, ...(owner ? { zIndex: 1, gap: 4 } : {}) },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Hairflix home"
          onPress={() => selectTab("home")}
          style={[s.row, owner && { gap: 7 }]}
        >
          <Image
            source={require("../../assets/icon.png")}
            style={{ width: owner ? 30 : 34, height: owner ? 30 : 34, borderRadius: 8 }}
            accessibilityLabel="Hairflix logo"
          />
          <View>
            <Text style={[s.h2, { marginBottom: 0, letterSpacing: owner ? 1 : 2, fontSize: owner ? 16 : 21 }]}>
              HAIRFLIX
            </Text>
            {owner && <Text style={[s.muted, { fontSize: 10 }]}>{user.platformAdmin ? "Administrator" : "Owner HQ"}</Text>}
          </View>
        </Pressable>
        {owner ? (
          <View style={[s.row, { gap: 1 }]}>
            <OwnerStoreSwitch value={ownerLocation} onChange={(value) => { L(value); setNotice(""); }} />
            <Pressable accessibilityRole="button" accessibilityLabel={notificationCount ? `Updates, ${notificationCount} unread` : "Updates"}
              onPress={() => selectTab("notifications")}
              style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <Icon name="notifications-outline" color={tab === "notifications" || notificationCount ? "#f07786" : c.text} />
            </Pressable>
          </View>
        ) : !staff ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={notificationCount ? `Updates, ${notificationCount} unread` : "Updates"}
            onPress={() => selectTab("notifications")}
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="notifications-outline" size={23} color={tab === "notifications" ? c.red : c.text} />
            {!!notificationCount && <View style={{ width: 7, height: 7, backgroundColor: c.red, borderRadius: 4, position: "absolute", top: 9, right: 10 }} />}
          </Pressable>
        ) : (
          <Text style={s.muted}>
            Barber Pro
          </Text>
        )}
      </View>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          ref={scroller}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: staff ? 20 : 16,
            paddingBottom: 35,
            maxWidth: owner ? 1120 : 780,
            width: "100%",
            alignSelf: "center",
          }}
          refreshControl={
            snapshot ? (
              <RefreshControl
                tintColor={c.red}
                refreshing={refreshing}
                onRefresh={() => {
                  R(true);
                  refresh()
                    .catch(() => {})
                    .finally(() => R(false));
                }}
              />
            ) : undefined
          }
        >
          {snapshot ? (
            <>
              {page && (owner ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={done}
                  style={[s.row, { alignSelf: "flex-start", minHeight: 44, paddingRight: 12, marginBottom: 4 }]}>
                  <Icon name="arrow-back" size={18} color="#f07786" />
                  <Text style={[s.text, { color: "#f07786" }]}>Back</Text>
                </Pressable>
              ) : (
                <Button label="Back" secondary icon="arrow-back" onPress={done} />
              ))}
              <View
                key={
                  page
                    ? JSON.stringify({
                        kind: page.kind,
                        id: page.id,
                        group: page.group,
                        scope: page.scope,
                      })
                    : tab
                }
                style={{ marginTop: staff && !owner ? 14 : 0 }}
              >
                {content()}
              </View>
              {!!error && (
                <Text accessibilityRole="alert" style={s.error}>
                  {error}
                </Text>
              )}
            </>
          ) : (
            <Auth />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      {!staff ? (
        <View style={{
          flexDirection: "row", paddingTop: 10, paddingBottom: 8, borderTopWidth: 1,
          borderColor: c.line, borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: "#18191c",
        }}>
          {customerTabs.map((item) => {
            const isBook = item.id === "booking";
            const selected = tab === item.id && page?.kind !== "booking";
            return (
              <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={item.label}
                accessibilityState={{ selected: isBook ? page?.kind === "booking" : selected }}
                onPress={isBook ? () => bookCustomer() : () => selectTab(item.id)}
                style={{ flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", gap: 4, marginTop: isBook ? -28 : 0 }}>
                {isBook ? (
                  <View style={{ width: 54, height: 54, borderRadius: 27, borderWidth: 4, borderColor: c.bg, backgroundColor: "#c52836", alignItems: "center", justifyContent: "center" }}>
                    <Icon name={item.icon} size={26} color="#fff" />
                  </View>
                ) : <Icon name={item.icon} color={selected ? "#f07786" : c.muted} />}
                <Text style={[s.muted, { fontSize: 11, color: selected || isBook ? c.text : c.muted }]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-around",
            paddingVertical: 12,
            borderTopWidth: 1,
            borderTopColor: c.line,
            backgroundColor: c.panel,
            ...(owner ? { backgroundColor: "#18191c", borderTopLeftRadius: 22, borderTopRightRadius: 22 } : {}),
          }}
        >
          {(owner ? [
            { id: "home", label: "Overview", icon: "home-outline" },
            { id: "calendar", label: "Calendar", icon: "calendar-outline" },
            { id: "team", label: "Team", icon: "people-outline" },
            { id: "messages", label: "Messages", icon: "chatbubbles-outline" },
            { id: "settings", label: "Manage", icon: "options-outline" },
          ] : [
            { id: "home", label: "Home", icon: "home-outline" },
            { id: "calendar", label: "Calendar", icon: "calendar-outline" },
            { id: "messages", label: "Messages", icon: "chatbubbles-outline" },
            {
              id: "notifications",
              label: notificationCount
                ? `Updates ${notificationCount}`
                : "Updates",
              icon: "notifications-outline",
            },
            { id: "settings", label: "Settings", icon: "options-outline" },
          ]).map((n) => (
            <Pressable
              key={n.id}
              accessibilityRole="button"
              accessibilityLabel={n.label}
              accessibilityState={{ selected: (owner ? ownerSection : tab) === n.id }}
              onPress={() => {
                T(n.id);
                P(null);
                client.clearError();
              }}
              style={{ alignItems: "center", padding: 5, gap: 5, ...(owner ? { flex: 1, minHeight: 44 } : {}) }}
            >
              <Icon
                name={n.icon as any}
                color={(owner ? ownerSection : tab) === n.id ? "#f07786" : c.muted}
              />
              <Text
                style={[
                  s.muted,
                  { fontSize: 10, color: (owner ? ownerSection : tab) === n.id ? c.text : c.muted },
                ]}
              >
                {n.label}
              </Text>
              {owner && <View style={{ width: 17, height: 2, borderRadius: 1, backgroundColor: ownerSection === n.id ? "#f07786" : "transparent" }} />}
            </Pressable>
          ))}
        </View>
      )}
    </SafeAreaView>
  );
}
export default function PlatformApp() {
  return (
    <PlatformProvider>
      <AppContent />
    </PlatformProvider>
  );
}
